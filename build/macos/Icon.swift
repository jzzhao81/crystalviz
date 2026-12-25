import AppKit

// A perspective-free crystal cell in the blue and amber of the two BZ views.
func draw(_ size: Int, to path: String) throws {
    let pixels = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: pixels)!
    let scale = CGFloat(size) / 1024
    NSGraphicsContext.current!.cgContext.scaleBy(x: scale, y: scale)
    let background = NSBezierPath(roundedRect: NSRect(x: 85, y: 85, width: 854, height: 854),
                                  xRadius: 190, yRadius: 190)
    NSGradient(starting: NSColor(srgbRed: 0.04, green: 0.08, blue: 0.21, alpha: 1),
               ending: NSColor(srgbRed: 0.09, green: 0.32, blue: 0.53, alpha: 1))!.draw(in: background, angle: 65)
    let points = [NSPoint(x: 512, y: 822), NSPoint(x: 780, y: 667), NSPoint(x: 780, y: 357),
                  NSPoint(x: 512, y: 202), NSPoint(x: 244, y: 357), NSPoint(x: 244, y: 667)]
    let center = NSPoint(x: 512, y: 512)
    for i in points.indices {
        let line = NSBezierPath()
        line.move(to: points[(i + 1) % 6])
        line.line(to: points[i])
        line.line(to: center)
        NSColor.white.withAlphaComponent(i % 2 == 0 ? 0.52 : 0.95).setStroke()
        line.lineWidth = 22
        line.stroke()
    }
    for (i, p) in (points + [center]).enumerated() {
        let radius: CGFloat = i == 6 ? 102 : 56
        let ball = NSBezierPath(ovalIn: NSRect(x: p.x - radius, y: p.y - radius,
                                              width: 2 * radius, height: 2 * radius))
        let blue = NSColor(srgbRed: 0.13, green: 0.64, blue: 1, alpha: 1)
        let amber = NSColor(srgbRed: 1, green: 0.56, blue: 0.04, alpha: 1)
        let hue = i == 6 ? amber : blue
        NSGradient(colors: [.white, hue, hue.shadow(withLevel: 0.32)!])!
            .draw(in: ball, relativeCenterPosition: NSPoint(x: -0.35, y: 0.45))
    }
    NSGraphicsContext.restoreGraphicsState()
    try pixels.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}

for n in [16, 32, 128, 256, 512] {
    let path = CommandLine.arguments[1] + "/icon_\(n)x\(n)"
    try draw(n, to: path + ".png")
    try draw(2 * n, to: path + "@2x.png")
}
