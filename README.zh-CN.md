# CrystalViz

[English](README.md) · **简体中文** · [操作与计算说明](docs/guide.zh-CN.md) · [发布说明](docs/releases/v1.0.2.md) · [软件引用](CITATION.cff)

CrystalViz 是离线运行的晶体结构、磁群对称性和布里渊区可视化工具。
打开晶体结构，查看或编辑原子磁矩，再切换到倒空间，就能对照磁序改变前后的布里渊区。软件界面为简体中文。

**[下载 macOS 通用安装包 v1.0.2](https://github.com/jzzhao81/crystalviz/releases/download/v1.0.2/CrystalViz-1.0.2-universal.dmg)** ·
[SHA-256 校验文件](https://github.com/jzzhao81/crystalviz/releases/download/v1.0.2/CrystalViz-1.0.2-universal.dmg.sha256) ·
[从源码构建浏览器版](#从源码构建)

![反铁磁 MnO 的非磁与磁性布里渊区叠加图及磁性 k 路径](docs/images/mno-overlay.png)

*在 MnO 示例中，蓝色磁性布里渊区的体积是琥珀色非磁布里渊区的一半。高对称点也按所属布里渊区着色。*

## 安装 Mac 版

支持 macOS 13 及以上的 Apple 芯片和 Intel Mac。无需另装运行环境或启动本地服务。

1. 把 DMG 和校验文件下载到同一目录，进入该目录运行
   `shasum -a 256 -c CrystalViz-1.0.2-universal.dmg.sha256`。校验失败时请停止安装。
2. 打开 DMG，将 **CrystalViz** 拖入 **Applications（应用程序）**，推出磁盘映像，再从「应用程序」启动。
3. 本版采用**临时签名，未经 Apple 公证**。若 macOS 无法验证开发者，请先阅读
   [Apple 的说明](https://support.apple.com/zh-cn/102445)。确认来源可信后，可在「系统设置 → 隐私与安全性」中选择「仍要打开」。
   若系统提示恶意软件或文件损坏，请停止安装。

## 用 MnO 观察反铁磁序与布里渊区折叠

1. 从「示例结构」选择 `MnO_AFM.mcif`。结构面板应显示磁群 **BNS 167.108**，类型为 IV。点击 Mn 原子查看位点信息。
2. 拖动晶体或沿 **x、y、z** 轴观察，再点「布里渊区」。切换时保持观察方向和画面旋转角度，按新模型的尺寸重新取景。
3. 切换「非磁 BZ」「磁 BZ」「叠加对比」，观察两套边界和高对称点。三个模式间切换时视角、缩放和平移均保持不变。
   两套布里渊区分别保留各自的路径，叠加时选取磁性高对称点。
4. 点选高对称点或点击「载入推荐路径」，导出 VASP 或 Quantum ESPRESSO 格式的路径。请与同一晶胞的结构文件配套使用。

![MnO 常规胞及相邻 Mn 层方向相反的磁矩](docs/images/mno-structure.png)

## 按指定角度旋转

点 **z** 俯视，把「步长」改为 **90°**，再点最右侧的蓝色弧形箭头，即可保持俯视并让画面顺时针或逆时针转 90°。
前两对箭头分别绕屏幕横轴和纵轴翻转。步长默认 15°，可输入小数。结构和布里渊区均可使用。

## 并排查看材料

一次打开或拖入多个文件，每个材料会占用一个标签，最多同时打开 6 个。
要对比内置示例，先选一个示例，再点「＋」新建标签并选择另一个示例。
点「并排对比」，再点击要操作的画面。蓝框标出当前材料，工具栏、侧栏和导出都跟随它。
每个标签独立保留磁矩、视角和 k 路径。关闭标签或更换示例前，请先导出要保留的修改。

## 文件与计算约定

| 操作 | 用法 |
| --- | --- |
| 导入 | 点击「打开文件」（Mac 快捷键 ⌘O），或拖入 CIF、mCIF、POSCAR、VASP 文件。 |
| 分析 | 测量键长和键角，查看不等价原子、位点对称性、Wyckoff 位置和磁群操作。 |
| 编辑 | 用笛卡尔或晶轴坐标编辑共线、非共线磁矩。非磁原胞忽略磁矩，仅用于查看。 |
| 导出 | 保存 CIF、mCIF、POSCAR、MAGMOM、VASP 或 QE 路径，或带可见标注的 PNG。关闭前请导出需要保留的修改。 |

- 本地 spglib 2.8.0 按轴矢量处理磁矩。默认位置容差为 0.01 Å，磁矩容差为 0.0001 μB。Wyckoff 字母来自忽略磁矩的结构。
- MAGMOM 独立使用 10⁻⁹ μB 非零判据，保留八位小数。可能舍入为零的弱磁矩用科学计数法表示。
  POSCAR 和 MAGMOM 请从同一晶胞导出。若原胞合并了磁矩不同的位点，请切回常规胞。
- 布里渊区按原胞绘制。导出的倒格分数坐标对应当前选中的结构晶胞，为保持路径连续，坐标可能超出 [0, 1)。
- 沿视线重叠的高对称点只显示靠近观察者的名称。旋转或放大使投影分开后，名称会重新显示。隐藏文字不影响选点或路径。
- 内置样例用于演示，Co₃Sn₂S₂ 和 KV₃Sb₅ 使用理想化模型。科研使用时请核对结构、磁矩、容差和推荐路径。

更多细节见[操作与计算说明](docs/guide.zh-CN.md)。

## 从源码构建

安装 Node.js 22 和 npm，在仓库根目录依次运行以下命令。

```sh
npm ci
npm run lint
npm test
npm run build
```

使用支持 WebGL 2 和 WebAssembly 的浏览器打开 `dist/CrystalViz.html`。
浏览器版可在 macOS、Windows 和 Linux 离线运行，各标签页的状态独立。
正式发布只上传 Mac 通用 DMG 和对应的 SHA-256 校验文件。

- **Mac 打包**。在安装了 Xcode 命令行工具的 macOS 上完成构建后，运行 `bash build/macos/package.sh`。
- **浏览器测试**。运行 `npm install --no-save --package-lock=false puppeteer-core@24`，
  设置 `CHROME_BIN` 指向本机 Chromium 可执行文件，然后执行 `node tests/headless_check.cjs`。
- **对称性计算**。源码已包含 WebAssembly 文件。如需重建，使用 Zig 0.14.1 和独立的
  [spglib v2.8.0](https://github.com/spglib/spglib/tree/v2.8.0) 源码副本运行 `bash build/spglib.sh /path/to/spglib`。

## 离线运行和可选静态预览

桌面版和本地浏览器版均在本机处理结构文件。Mac 版启用了 App Sandbox，声明了启动 WebKit 所需的出站客户端权限，
阻止页面向外部网络发送请求，未申请服务器监听权限。

Gemini / AI Studio 的可选静态预览入口仍然保留。只有手动运行 `npm start` 或 `npm run dev`
才会启动只读预览服务，监听 `0.0.0.0`，端口由 `PORT` 指定，默认为 3000。
预览服务只提供构建后的页面和健康检查，不提供结构上传和分析接口。请仅在可信的预览环境中使用。

## 引用与许可

Jianzhou Zhao. *CrystalViz*, version 1.0.2 (2026)。详见 [CITATION.cff](CITATION.cff)。
点击软件左上角的 **CrystalViz** 可离线查看版本、软件引用和完整许可文本。

原创部分 © 2026 Jianzhou Zhao，采用 [Apache License 2.0](LICENSE)。
第三方代码与数据保留各自许可，详见 [NOTICE](NOTICE) 和[第三方声明](THIRD_PARTY_NOTICES.md)。
科研使用时，请同时引用实际使用的科学计算工具和原始数据来源。
