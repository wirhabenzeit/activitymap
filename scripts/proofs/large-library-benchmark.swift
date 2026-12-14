// Portable Swift measurement of the production compact-summary codec against
// the same synthetic library vectors as scripts/benchmark-large-library.ts.
// Compiled with the generated DTOs and CompactStreamCodec, so it exercises the
// native encode/decode path without a simulator or physical device.
//
// Usage: large-library-benchmark <vectors.json> <repetitions>
// Prints one JSON object. Physical-device latency, SwiftData allocation and
// peak app memory are not measured here.

import Foundation

struct Vector: Decodable {
    let name: String
    let summary: ActivityMapAPI.StreamSummary
    let compact: ActivityMapAPI.CompactStreamSummary
}

struct Distribution {
    let min: Double
    let median: Double
    let p95: Double
    let max: Double

    init(_ values: [Double]) {
        let sorted = values.sorted()
        func pick(_ fraction: Double) -> Double {
            guard !sorted.isEmpty else { return 0 }
            return sorted[Swift.min(sorted.count - 1, Int(Double(sorted.count) * fraction))]
        }
        min = sorted.first ?? 0
        median = pick(0.5)
        p95 = pick(0.95)
        max = sorted.last ?? 0
    }
}

let arguments = CommandLine.arguments
guard arguments.count >= 2 else {
    FileHandle.standardError.write(Data("usage: large-library-benchmark <vectors.json> [repetitions]\n".utf8))
    exit(2)
}
let vectors = try JSONDecoder().decode([Vector].self, from: Data(contentsOf: URL(fileURLWithPath: arguments[1])))
let repetitions = arguments.count > 2 ? (Int(arguments[2]) ?? 5) : 5

func now() -> UInt64 { DispatchTime.now().uptimeNanoseconds }
func milliseconds(_ from: UInt64, _ to: UInt64) -> Double { Double(to - from) / 1_000_000 }
func peakRSSBytes() -> Int64 {
    var usage = rusage()
    getrusage(RUSAGE_SELF, &usage)
    return Int64(usage.ru_maxrss)
}

// Correctness first: every native encode must equal the recorded compact
// envelope and decode back to the original rounded summary.
for vector in vectors {
    let encoded = try CompactStreamCodec.encode(vector.summary)
    precondition(encoded == vector.compact, "encode mismatch: \(vector.name)")
    let decoded = try CompactStreamCodec.decode(vector.compact)
    precondition(decoded == vector.summary, "decode mismatch: \(vector.name)")
}

var encodeTotals: [Double] = []
var decodeTotals: [Double] = []
var encodeOps: [Double] = []
var decodeOps: [Double] = []
for _ in 0..<repetitions {
    let encodeStart = now()
    for vector in vectors {
        let started = now()
        _ = try CompactStreamCodec.encode(vector.summary)
        encodeOps.append(milliseconds(started, now()))
    }
    encodeTotals.append(milliseconds(encodeStart, now()))

    let decodeStart = now()
    for vector in vectors {
        let started = now()
        _ = try CompactStreamCodec.decode(vector.compact)
        decodeOps.append(milliseconds(started, now()))
    }
    decodeTotals.append(milliseconds(decodeStart, now()))
}

// Persistence proxy: per-record JSON files, matching the TS harness's file
// allocation measure. A packed SQLite/SwiftData store does not pay this
// per-row block overhead.
let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: directory) }
let encoder = JSONEncoder()
var encodedBytes = 0
var apparentBytes = 0
var allocatedBytes = 0
var singleFile = Data()
for vector in vectors {
    let data = try encoder.encode(vector.compact)
    encodedBytes += data.count
    singleFile.append(data)
    let url = directory.appendingPathComponent("\(vector.name).json")
    try data.write(to: url, options: .atomic)
    let values = try url.resourceValues(forKeys: [.fileSizeKey, .fileAllocatedSizeKey])
    apparentBytes += values.fileSize ?? 0
    allocatedBytes += values.fileAllocatedSize ?? values.fileSize ?? 0
}
let singleURL = directory.appendingPathComponent("library.jsonl")
try singleFile.write(to: singleURL, options: .atomic)
let singleValues = try singleURL.resourceValues(forKeys: [.fileSizeKey, .fileAllocatedSizeKey])

let report: [String: Any] = [
    "swift": "Apple Swift (swiftc -O)",
    "platform": "\(ProcessInfo.processInfo.operatingSystemVersionString)",
    "vectors": vectors.count,
    "repetitions": repetitions,
    "roundTrips": vectors.count * repetitions,
    "encodeTotalMs": [
        "min": Distribution(encodeTotals).min,
        "median": Distribution(encodeTotals).median,
        "p95": Distribution(encodeTotals).p95,
        "max": Distribution(encodeTotals).max,
    ],
    "decodeTotalMs": [
        "min": Distribution(decodeTotals).min,
        "median": Distribution(decodeTotals).median,
        "p95": Distribution(decodeTotals).p95,
        "max": Distribution(decodeTotals).max,
    ],
    "encodeMsPerSummary": [
        "median": Distribution(encodeOps).median,
        "p95": Distribution(encodeOps).p95,
    ],
    "decodeMsPerSummary": [
        "median": Distribution(decodeOps).median,
        "p95": Distribution(decodeOps).p95,
    ],
    "persistence": [
        "recordFiles": vectors.count,
        "encodedBytes": encodedBytes,
        "apparentBytes": apparentBytes,
        "allocatedBytes": allocatedBytes,
        "allocationOverheadBytes": allocatedBytes - apparentBytes,
        "singleFileBytes": singleValues.fileSize ?? 0,
        "singleFileAllocatedBytes": singleValues.fileAllocatedSize ?? singleValues.fileSize ?? 0,
    ],
    "peakRssBytes": peakRSSBytes(),
]
let output = try JSONSerialization.data(withJSONObject: report, options: [.sortedKeys])
FileHandle.standardOutput.write(output)
FileHandle.standardOutput.write(Data("\n".utf8))
