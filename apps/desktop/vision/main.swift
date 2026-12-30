import CoreGraphics
import CoreMedia
import Foundation
import ImageIO
import NaturalLanguage
import SoundAnalysis
import UniformTypeIdentifiers
import Vision

struct Label: Encodable { let name: String; let confidence: Float }
struct Picture: Encodable {
  var path: String
  var labels: [Label] = []
  var text: [String] = []
  var faces = 0
  var score: Float?
  var utility = false
  /// A unit vector of 768 numbers, one signed byte each, in base64. Near pictures have near vectors.
  var print: String?
  var error: String?
}
struct Question: Decodable { let terms: [String]; let labels: [String] }
struct Related: Encodable { let label: String; let distance: Double }

struct Failure: Encodable { let detector: String; let code: String; let message: String }

/// Some Macs refuse the Neural Engine to a program, and then the default devices fail but the processor works.
func perform(_ requests: [VNRequest], _ handler: VNImageRequestHandler) throws {
  do { try handler.perform(requests) } catch {
    for request in requests {
      for (stage, devices) in try request.supportedComputeStageDevices {
        if let cpu = devices.first(where: { if case .cpu = $0 { return true } else { return false } }) { request.setComputeDevice(cpu, for: stage) }
      }
    }
    try handler.perform(requests)
  }
}

/// Runs each detector alone, so one failure does not hide the others.
func failures(_ path: String, _ detectors: [(String, VNRequest)]) -> [Failure] {
  let handler = VNImageRequestHandler(url: URL(fileURLWithPath: path))
  return detectors.compactMap { name, request in
    do { try perform([request], handler); return nil } catch {
      let e = error as NSError
      return Failure(detector: name, code: "\(e.domain):\(e.code)", message: e.localizedDescription)
    }
  }
}

func readable(_ path: String) -> Bool {
  guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return false }
  return CGImageSourceCreateImageAtIndex(source, 0, nil) != nil
}

func look(_ path: String) -> Picture {
  var out = Picture(path: path)
  let classify = VNClassifyImageRequest()
  let faces = VNDetectFaceRectanglesRequest()
  let text = VNRecognizeTextRequest()
  text.recognitionLevel = .accurate
  text.automaticallyDetectsLanguage = true
  let print = VNGenerateImageFeaturePrintRequest()
  print.revision = VNGenerateImageFeaturePrintRequestRevision2
  var requests: [VNRequest] = [classify, faces, text, print]
  var aesthetics: VNRequest?
  if #available(macOS 15.0, *) {
    let request = VNCalculateImageAestheticsScoresRequest()
    aesthetics = request
    requests.append(request)
  }
  do {
    try perform(requests, VNImageRequestHandler(url: URL(fileURLWithPath: path)))
    out.labels = (classify.results ?? [])
      .filter { $0.confidence >= 0.2 }
      .sorted { $0.confidence > $1.confidence }.prefix(24)
      .map { Label(name: $0.identifier.replacingOccurrences(of: "_", with: " "), confidence: $0.confidence) }
    if let found = print.results?.first {
      out.print = found.data.withUnsafeBytes { Data($0.bindMemory(to: Float.self).map { UInt8(bitPattern: Int8(max(-127, min(127, ($0 * 508).rounded())))) }) }.base64EncodedString()
    }
    out.faces = faces.results?.count ?? 0
    out.text = (text.results ?? []).compactMap { $0.topCandidates(1).first }
      .filter { $0.confidence >= 0.5 && $0.string.count > 1 }.prefix(20).map { $0.string }
    if #available(macOS 15.0, *), let found = (aesthetics as? VNCalculateImageAestheticsScoresRequest)?.results?.first {
      out.score = found.overallScore
      out.utility = found.isUtility
    }
  } catch { out.error = error.localizedDescription }
  return out
}

func related(_ question: Question) -> [String: [Related]] {
  guard let words = NLEmbedding.wordEmbedding(for: .english) else { return [:] }
  var out: [String: [Related]] = [:]
  for term in question.terms where words.contains(term) {
    out[term] = question.labels.compactMap { label in
      let distances = label.split(separator: " ").map(String.init).filter { words.contains($0) }
        .map { words.distance(between: term, and: $0) }
      guard let nearest = distances.min() else { return nil }
      return Related(label: label, distance: nearest)
    }.sorted { $0.distance < $1.distance }
  }
  return out
}

struct Unreadable: LocalizedError {
  let path: String
  var errorDescription: String? { "A picture cannot be read: \(path)" }
}
struct Point: Encodable { let x: Double; let y: Double }

struct Focus: Encodable { var point: Point?; var unreadable = false; var failures: [Failure] = [] }

/// The point that a crop must keep: the largest face, else a person, else what a viewer looks at first. From the top left.
func focus(_ path: String) -> Focus {
  guard readable(path) else { return Focus(unreadable: true) }
  let faces = VNDetectFaceRectanglesRequest()
  let people = VNDetectHumanRectanglesRequest()
  people.upperBodyOnly = false
  let attention = VNGenerateAttentionBasedSaliencyImageRequest()
  let failed = failures(path, [("face", faces), ("person", people), ("attention", attention)])
  let area = { (r: CGRect) in r.width * r.height }
  let largest = { (all: [CGRect]) in all.max { area($0) < area($1) } }
  let found = largest((faces.results ?? []).map { $0.boundingBox }) ?? largest((people.results ?? []).filter { $0.confidence > 0.5 }.map { $0.boundingBox })
    ?? largest((attention.results?.first?.salientObjects ?? []).map { $0.boundingBox })
  return Focus(point: found.map { Point(x: $0.midX, y: 1 - $0.midY) }, failures: failed)
}

struct Subject: Encodable { let kind: String; let confidence: Float; let x: Double; let y: Double; let w: Double; let h: Double }
struct Subjects: Encodable { var subjects: [Subject] = []; var unreadable = false; var failures: [Failure] = [] }

/// The faces, the people and the objects that stand out in one picture. From the top left, 0 to 1.
func subjects(_ path: String) -> Subjects {
  guard readable(path) else { return Subjects(unreadable: true) }
  let faces = VNDetectFaceRectanglesRequest()
  let people = VNDetectHumanRectanglesRequest()
  people.upperBodyOnly = false
  let objects = VNGenerateObjectnessBasedSaliencyImageRequest()
  let failed = failures(path, [("face", faces), ("person", people), ("object", objects)])
  let named = { (kind: String, all: [VNDetectedObjectObservation]) in
    all.map { o in Subject(kind: kind, confidence: o.confidence, x: o.boundingBox.minX, y: 1 - o.boundingBox.maxY, w: o.boundingBox.width, h: o.boundingBox.height) }
  }
  return Subjects(subjects: named("face", faces.results ?? []) + named("person", people.results ?? []) + named("object", objects.results?.first?.salientObjects ?? []), failures: failed)
}

struct Resize: Decodable { let files: [String]; let side: Int }

func picture(_ path: String, _ longest: Int) throws -> CGImage {
  let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: longest]
  guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
    let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
  else { throw Unreadable(path: path) }
  return image
}

/// The whole picture in a square, three bytes for each pixel. The search model learned from pictures in this form.
func square(_ path: String, _ side: Int) throws -> Data {
  let image = try picture(path, side * 3)
  var rgba = [UInt8](repeating: 0, count: side * side * 4)
  let drawn = rgba.withUnsafeMutableBytes { bytes -> Bool in
    guard let context = CGContext(data: bytes.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return false }
    context.interpolationQuality = .high
    context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
    return true
  }
  guard drawn else { throw Unreadable(path: path) }
  var out = Data(capacity: side * side * 3)
  for i in stride(from: 0, to: rgba.count, by: 4) { out.append(contentsOf: rgba[i..<i + 3]) }
  return out
}

func jpeg(_ path: String, _ longest: Int) throws -> String {
  let out = NSMutableData()
  guard let target = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { throw Unreadable(path: path) }
  CGImageDestinationAddImage(target, try picture(path, longest), [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
  guard CGImageDestinationFinalize(target) else { throw Unreadable(path: path) }
  return (out as Data).base64EncodedString()
}

struct Sounds: Encodable { var speech: [Double] = []; var singing: [Double] = []; var music: [Double] = []; var crowd: [Double] = [] }

final class Listener: NSObject, SNResultsObserving {
  var heard = Sounds()
  var failed: Error?
  func request(_ request: SNRequest, didProduce result: SNResult) {
    guard let result = result as? SNClassificationResult else { return }
    func most(_ names: [String]) -> Double { names.compactMap { result.classification(forIdentifier: $0)?.confidence }.max() ?? 0 }
    func rounded(_ v: Double) -> Double { (v * 100).rounded() / 100 }
    heard.speech.append(rounded(most(["speech", "whispering", "shout", "yell", "children_shouting", "screaming"])))
    heard.singing.append(rounded(most(["singing", "choir_singing", "rapping", "humming"])))
    heard.music.append(rounded(most(["music"])))
    heard.crowd.append(rounded(most(["crowd", "chatter", "babble", "cheering", "applause", "laughter"])))
  }
  func request(_ request: SNRequest, didFailWithError error: Error) { failed = error }
}

/// What kind of sound each second of a sound file holds.
func sounds(_ path: String) throws -> Sounds {
  let request = try SNClassifySoundRequest(classifierIdentifier: .version1)
  request.windowDuration = CMTime(value: 1, timescale: 1)
  request.overlapFactor = 0
  let analyzer = try SNAudioFileAnalyzer(url: URL(fileURLWithPath: path))
  let listener = Listener()
  try analyzer.add(request, withObserver: listener)
  analyzer.analyze()
  if let failed = listener.failed { throw failed }
  return listener.heard
}

func emit<T: Encodable>(_ value: T) throws {
  FileHandle.standardOutput.write(try JSONEncoder().encode(value) + Data("\n".utf8))
}

let input = FileHandle.standardInput.readDataToEndOfFile()
switch CommandLine.arguments.dropFirst().first {
case "look": try emit(try JSONDecoder().decode([String].self, from: input).map { path in autoreleasepool { look(path) } })
case "focus": try emit(try JSONDecoder().decode([String].self, from: input).map { path in autoreleasepool { focus(path) } })
case "subjects": try emit(try JSONDecoder().decode([String].self, from: input).map { path in autoreleasepool { subjects(path) } })
case "related": try emit(related(try JSONDecoder().decode(Question.self, from: input)))
case "sounds": try emit(try sounds(try JSONDecoder().decode(String.self, from: input)))
case "pixels":
  let ask = try JSONDecoder().decode(Resize.self, from: input)
  for path in ask.files { FileHandle.standardOutput.write(try autoreleasepool { try square(path, ask.side) }) }
case "jpeg":
  let ask = try JSONDecoder().decode(Resize.self, from: input)
  try emit(try ask.files.map { path in try autoreleasepool { try jpeg(path, ask.side) } })
default:
  FileHandle.standardError.write(Data("usage: roughcut-vision look|focus|subjects|related|sounds|pixels|jpeg < input.json\n".utf8))
  exit(2)
}
