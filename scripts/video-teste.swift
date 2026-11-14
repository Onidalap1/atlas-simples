// Gera um MP4 H.264 curto (1280x720, 10 fps, sem áudio) com linhas de texto na tela e um contador de segundos.
// Só para a instância de teste (`npm run teste-nuvio`): usa AVFoundation/CoreText do próprio macOS, nada baixado.
// Uso: video-teste <saida.mp4> <segundos> <linha1> [linha2 ...]
import AVFoundation
import CoreGraphics
import CoreText
import Foundation

let args = CommandLine.arguments

// Conferência (no lugar do ffprobe): video-teste --probe <arquivo> → uma linha JSON.
if args.count == 3 && args[1] == "--probe" {
  let asset = AVURLAsset(url: URL(fileURLWithPath: args[2]))
  let done = DispatchSemaphore(value: 0)
  Task {
    var info: [String: Any] = [:]
    do {
      info["playable"] = try await asset.load(.isPlayable)
      info["seconds"] = try await asset.load(.duration).seconds
      let tracks = try await asset.loadTracks(withMediaType: .video)
      if let t = tracks.first {
        let size = try await t.load(.naturalSize)
        info["width"] = Int(size.width); info["height"] = Int(size.height)
        let formats = try await t.load(.formatDescriptions)
        info["codec"] = formats.map { f -> String in
          let c = CMFormatDescriptionGetMediaSubType(f)
          return String([24, 16, 8, 0].map { Character(UnicodeScalar(UInt8((c >> $0) & 0xff))) })
        }.joined(separator: ",")
      }
      info["videoTracks"] = tracks.count
    } catch { info["error"] = String(describing: error) }
    let data = try! JSONSerialization.data(withJSONObject: info, options: [.sortedKeys])
    print(String(data: data, encoding: .utf8)!)
    done.signal()
  }
  done.wait()
  exit(0)
}

guard args.count >= 4, let seconds = Int(args[2]), seconds > 0, seconds <= 120 else {
  FileHandle.standardError.write("uso: video-teste <saida.mp4> <segundos> <linha1> [linha2 ...]\n".data(using: .utf8)!)
  exit(2)
}
let out = URL(fileURLWithPath: args[1])
let lines = Array(args[3...])
let width = 1280, height = 720, fps: Int32 = 10
try? FileManager.default.removeItem(at: out)

let writer = try AVAssetWriter(outputURL: out, fileType: .mp4)
writer.shouldOptimizeForNetworkUse = true // moov no começo: o player toca antes de baixar tudo
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264,
  AVVideoWidthKey: width,
  AVVideoHeightKey: height,
  AVVideoCompressionPropertiesKey: [
    AVVideoAverageBitRateKey: 800_000,
    AVVideoProfileLevelKey: AVVideoProfileLevelH264MainAutoLevel,
    AVVideoMaxKeyFrameIntervalKey: Int(fps),
  ],
])
input.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB,
  kCVPixelBufferWidthKey as String: width,
  kCVPixelBufferHeightKey as String: height,
])
writer.add(input)
guard writer.startWriting() else { FileHandle.standardError.write("falha ao iniciar o gravador\n".data(using: .utf8)!); exit(1) }
writer.startSession(atSourceTime: .zero)

func draw(_ text: String, size: CGFloat, x: CGFloat, y: CGFloat, in ctx: CGContext, gray: CGFloat = 1) {
  let font = CTFontCreateWithName("Helvetica-Bold" as CFString, size, nil)
  let attrs: [NSAttributedString.Key: Any] = [
    NSAttributedString.Key(kCTFontAttributeName as String): font,
    NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red: gray, green: gray, blue: gray, alpha: 1),
  ]
  let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attrs))
  ctx.textPosition = CGPoint(x: x, y: y)
  CTLineDraw(line, ctx)
}

let total = Int(fps) * seconds
for frame in 0..<total {
  while !input.isReadyForMoreMediaData { usleep(1000) }
  var buffer: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &buffer)
  guard let pb = buffer else { exit(1) }
  CVPixelBufferLockBaseAddress(pb, [])
  let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pb), width: width, height: height, bitsPerComponent: 8,
                      bytesPerRow: CVPixelBufferGetBytesPerRow(pb), space: CGColorSpaceCreateDeviceRGB(),
                      bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
  ctx.setFillColor(CGColor(red: 0.05, green: 0.15, blue: 0.35, alpha: 1))
  ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
  // Barra que anda: mostra que o vídeo está tocando (e não parado num quadro).
  ctx.setFillColor(CGColor(red: 0.2, green: 0.8, blue: 0.4, alpha: 1))
  ctx.fill(CGRect(x: 0, y: 0, width: CGFloat(width) * CGFloat(frame + 1) / CGFloat(total), height: 24))
  var y = CGFloat(height) - 90
  for (i, text) in lines.enumerated() {
    draw(text, size: i == 0 ? 52 : 34, x: 60, y: y, in: ctx, gray: i == 0 ? 1 : 0.9)
    y -= i == 0 ? 80 : 56
  }
  draw(String(format: "%02d s / %02d s", frame / Int(fps), seconds), size: 40, x: CGFloat(width) - 300, y: 60, in: ctx, gray: 0.8)
  CVPixelBufferUnlockBaseAddress(pb, [])
  adaptor.append(pb, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: fps))
}
input.markAsFinished()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
if writer.status != .completed { FileHandle.standardError.write("falha ao gravar o vídeo\n".data(using: .utf8)!); exit(1) }
