import Foundation
import NaturalLanguage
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

func look(_ path: String) -> Picture {
  var out = Picture(path: path)
  let classify = VNClassifyImageRequest()
  let faces = VNDetectFaceRectanglesRequest()
  let text = VNRecognizeTextRequest()
  text.recognitionLevel = .accurate
  text.automaticallyDetectsLanguage = true
  let print = VNGenerateImageFeaturePrintRequest()
  if #available(macOS 14.0, *) { print.revision = VNGenerateImageFeaturePrintRequestRevision2 }
  var requests: [VNRequest] = [classify, faces, text, print]
  var aesthetics: VNRequest?
  if #available(macOS 15.0, *) {
    let request = VNCalculateImageAestheticsScoresRequest()
    aesthetics = request
    requests.append(request)
  }
  do {
    try VNImageRequestHandler(url: URL(fileURLWithPath: path)).perform(requests)
    out.labels = (classify.results ?? [])
      .filter { $0.confidence >= 0.2 }
      .sorted { $0.confidence > $1.confidence }.prefix(24)
      .map { Label(name: $0.identifier.replacingOccurrences(of: "_", with: " "), confidence: $0.confidence) }
    if #available(macOS 14.0, *), let found = print.results?.first {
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

func emit<T: Encodable>(_ value: T) throws {
  FileHandle.standardOutput.write(try JSONEncoder().encode(value) + Data("\n".utf8))
}

let input = FileHandle.standardInput.readDataToEndOfFile()
switch CommandLine.arguments.dropFirst().first {
case "look": try emit(try JSONDecoder().decode([String].self, from: input).map { path in autoreleasepool { look(path) } })
case "related": try emit(related(try JSONDecoder().decode(Question.self, from: input)))
default:
  FileHandle.standardError.write(Data("usage: travel-vision look|related < input.json\n".utf8))
  exit(2)
}
