import AppKit
import WebKit

// Keep the release HTML byte-identical. Capture its Blob downloads without
// fetching blob URLs (the offline document forbids all connections).
let downloads = """
(() => {
  const blobs = new Map();
  const make = URL.createObjectURL.bind(URL);
  const discard = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = blob => {
    const url = make(blob);
    blobs.set(url, blob);
    return url;
  };
  URL.revokeObjectURL = url => { blobs.delete(url); discard(url); };
  document.addEventListener('click', event => {
    const a = event.target.closest('a[download]');
    if (!a || !blobs.has(a.href)) return;
    event.preventDefault();
    const reader = new FileReader();
    reader.onload = () => window.webkit.messageHandlers.save.postMessage({
      name: a.download, data: reader.result.split(',')[1]
    });
    reader.onerror = () => document.getElementById('status').textContent = '无法读取导出内容';
    reader.readAsDataURL(blobs.get(a.href));
  }, true);
})();
"""

@MainActor
final class CrystalViz: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let html = Bundle.main.url(forResource: "CrystalViz", withExtension: "html")!
    private var window: NSWindow!
    private var view: WKWebView!
    private let smoke = CommandLine.arguments.contains("--smoke-test")

    private func isViewer(_ url: URL?) -> Bool {
        return url?.absoluteString == "about:blank"
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        func submenu(_ title: String) -> NSMenu {
            let sub = NSMenu(title: title)
            menu.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = sub
            return sub
        }
        let app = submenu("CrystalViz")
        app.addItem(withTitle: "关于 CrystalViz", action: #selector(about), keyEquivalent: "").target = self
        app.addItem(.separator())
        app.addItem(withTitle: "退出 CrystalViz", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = submenu("文件")
        file.addItem(withTitle: "打开结构…", action: #selector(openFile), keyEquivalent: "o").target = self
        file.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = submenu("编辑")
        for (title, action, key) in [("撤销", "undo:", "z"), ("剪切", "cut:", "x"), ("复制", "copy:", "c"),
                                    ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        NSApp.mainMenu = menu
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "save")
        config.userContentController.addUserScript(WKUserScript(source: downloads,
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 800)
        let size = NSSize(width: min(screen.width, 1480), height: min(screen.height - 36, 940))
        view = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: config)
        view.uiDelegate = self
        view.navigationDelegate = self
        window = NSWindow(contentRect: view.frame, styleMask: [.titled, .closable, .resizable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.title = "CrystalViz"
        window.contentView = view
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        // Install the network block before loading any document, in addition to
        // the viewer's offline CSP and the main-frame navigation restriction.
        let rules = """
        [
          {"trigger":{"url-filter":"^http"},"action":{"type":"block"}},
          {"trigger":{"url-filter":"^ws"},"action":{"type":"block"}},
          {"trigger":{"url-filter":"^ftp"},"action":{"type":"block"}}
        ]
        """
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "CrystalVizOffline", encodedContentRuleList: rules
        ) { list, error in
            guard let list = list else {
                if self.smoke { print("FAIL: offline rules", String(describing: error)); exit(1) }
                let alert = NSAlert()
                alert.messageText = "无法启用离线保护，已停止加载"
                alert.runModal()
                NSApp.terminate(nil)
                return
            }
            self.view.configuration.userContentController.add(list)
            self.loadViewer()
        }
    }

    private func loadViewer() {
        // The viewer is self-contained. Give WebKit only its contents and
        // no access to the app bundle or to any other file on disk.
        do {
            let document = try String(contentsOf: html, encoding: .utf8)
            view.loadHTMLString(document, baseURL: nil)
        } catch {
            if smoke { print("FAIL: reading bundle", error.localizedDescription); exit(1) }
            NSAlert(error: error).runModal()
            NSApp.terminate(nil)
        }
        if smoke {
            DispatchQueue.main.asyncAfter(deadline: .now() + 35) {
                print("FAIL: WebKit startup or export timeout", self.view.estimatedProgress, self.view.isLoading)
                exit(1)
            }
        }
    }

    @objc func openFile() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = true
        panel.beginSheetModal(for: window) { response in
            guard response == .OK else { return }
            do {
                let files = try panel.urls.map { url in
                    ["name": url.lastPathComponent, "text": try String(contentsOf: url, encoding: .utf8)]
                }
                // Pass the selected file to the existing drop handler as data only.
                self.view.callAsyncJavaScript("""
                    const transfer = new DataTransfer();
                    for (const file of files) transfer.items.add(new File([file.text], file.name));
                    document.getElementById('viewport').dispatchEvent(
                        new DragEvent('drop', {dataTransfer: transfer}));
                    """, arguments: ["files": files], in: nil, in: .page,
                    completionHandler: nil)
            } catch { NSAlert(error: error).runModal() }
        }
    }

    @objc func about() {
        view.evaluateJavaScript("document.getElementById('btn-about').click()")
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, isViewer(webView.url) else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed = isViewer(action.request.url) && action.targetFrame?.isMainFrame == true
        decisionHandler(allowed ? .allow : .cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if smoke { print("FAIL: web process terminated"); exit(1) }
        let alert = NSAlert()
        alert.messageText = "显示进程已退出"
        alert.informativeText = "请关闭并重新打开 CrystalViz。"
        alert.runModal()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if smoke { print("FAIL: navigation", error.localizedDescription); exit(1) }
        NSAlert(error: error).runModal()
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, isViewer(message.webView?.url),
              let value = message.body as? [String: String], let name = value["name"],
              name.range(of: "^[A-Za-z0-9_.-]+$", options: .regularExpression) != nil,
              !name.hasPrefix("."), let encoded = value["data"], let data = Data(base64Encoded: encoded)
        else { return }
        if smoke {
            guard name.hasPrefix("MAGMOM"), String(data: data, encoding: .utf8)?.contains("MAGMOM") == true else {
                print("FAIL: unexpected export")
                exit(1)
            }
            print("PASS: WebKit, WebGL 2, magnetic analysis, BZ orientation, step rotation, material tabs, MAGMOM export")
            exit(0)
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.beginSheetModal(for: window) { response in
            var status = "已取消保存"
            if response == .OK, let destination = panel.url {
                do {
                    try data.write(to: destination, options: .atomic)
                    status = "已保存：" + destination.lastPathComponent
                } catch {
                    status = "保存失败"
                    NSAlert(error: error).runModal()
                }
            }
            self.view.callAsyncJavaScript("document.getElementById('status').textContent = status",
                arguments: ["status": status], in: nil, in: .page, completionHandler: nil)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard smoke else { return }
        webView.callAsyncJavaScript("""
            const el = id => document.getElementById(id);
            const waitFor = async predicate => {
                for (let i = 0; i < 120; i++) {
                    if (predicate()) return;
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
                throw Error('Not ready: ' + el('status').textContent);
            };
            await waitFor(() => el('sample-select').options.length > 1);
            const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]').content;
            if (!policy.includes("connect-src 'none'")) throw Error('Missing offline policy');
            el('btn-about').click();
            if (!el('about').open) throw Error('About failed');
            el('close-about').click();
            el('sample-select').value = 'MnO_AFM.mcif';
            el('sample-select').dispatchEvent(new Event('change'));
            await waitFor(() => el('struct-info').textContent.includes('167.108') && window.crystalviz.state.structureGroup);
            const { viewer, state } = window.crystalviz;
            for (const [axis, tab] of [['x', 'bz'], ['y', 'structure']]) {
                viewer.viewAlong(axis);
                const orientation = viewer.camera.quaternion.clone();
                el('tab-' + tab).click();
                await waitFor(() => state.view === tab);
                if (orientation.angleTo(viewer.camera.quaternion) > 1e-7) {
                    throw Error('Orientation changed on switch to ' + tab);
                }
            }
            viewer.viewAlong('z');
            el('turn-step').value = '90';
            document.querySelector('[data-turn="cw"]').click();
            if (Math.abs(viewer.camera.up.x + 1) > 1e-7) throw Error('Quarter turn failed');
            el('add-material').click();
            await waitFor(() => el('sample-select').options.length > 1);
            el('sample-select').value = 'Si.vasp';
            el('sample-select').dispatchEvent(new Event('change'));
            await waitFor(() => window.crystalviz.state !== state && window.crystalviz.state.structureGroup);
            el('compare').click();
            if (document.querySelectorAll('.viewport:not([hidden]) canvas').length !== 2) {
                throw Error('Comparison view failed');
            }
            document.querySelector('.material-tab:last-child .close-material').click();
            if (window.crystalviz.state !== state || el('turn-step').valueAsNumber !== 90) {
                throw Error('Material tab state lost');
            }
            el('export-fmt').value = 'magmom';
            el('btn-export-struct').click();
            """, arguments: [:], in: nil, in: .page) { result in
                if case .failure(let error) = result {
                    print("FAIL: WebKit smoke test", error)
                    exit(1)
                }
            }
    }
}

@main
enum Main {
    @MainActor static func main() {
        let app = NSApplication.shared
        let delegate = CrystalViz()
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
