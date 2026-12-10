import CoreGraphics
import Foundation
import ImageIO

func pixels(_ file: String) throws -> (width: Int, height: Int, bytes: Data) {
    let url = URL(fileURLWithPath: file) as CFURL
    guard let source = CGImageSourceCreateWithURL(url, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
          let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: image.width, height: image.height,
                                  bitsPerComponent: 8, bytesPerRow: image.width * 4,
                                  space: colorSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let data = context.data else {
        throw CocoaError(.fileReadCorruptFile)
    }
    context.setBlendMode(.copy)
    context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    return (image.width, image.height, Data(bytes: data, count: context.bytesPerRow * image.height))
}

let expected = try pixels(CommandLine.arguments[1])
let actual = try pixels(CommandLine.arguments[2])
guard expected.width == actual.width, expected.height == actual.height, expected.bytes == actual.bytes else {
    FileHandle.standardError.write(Data("Registered icon pixels differ from source\n".utf8))
    exit(1)
}
print("Registered icon matches source at \(actual.width)x\(actual.height)")
