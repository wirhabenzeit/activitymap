import Foundation
import zlib

/// Writes a ZIP archive entry by entry, so its size does not depend on memory.
/// Covers what the GPX export needs: deflated files with UTF-8 names, without
/// directories, encryption or ZIP64.
nonisolated struct ZIPArchiveWriter: ~Copyable {
    enum WriteError: Error { case tooLarge }

    private struct Entry {
        let name: Data
        let method: UInt16
        let checksum: UInt32
        let compressedSize: UInt32
        let size: UInt32
        let offset: UInt32
    }

    private let handle: FileHandle
    private let time: UInt16
    private let date: UInt16
    private var entries: [Entry] = []
    private var offset = 0

    init(url: URL, modified: Date = .now) throws {
        try Data().write(to: url)
        handle = try FileHandle(forWritingTo: url)
        // DOS timestamps have no timezone: archivers show them as local time.
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day, .hour, .minute, .second], from: modified)
        time = UInt16(parts.hour! << 11 | parts.minute! << 5 | parts.second! / 2)
        date = UInt16(min(max(parts.year! - 1980, 0), 127) << 9 | parts.month! << 5 | parts.day!)
    }

    deinit { try? handle.close() }

    mutating func add(name: String, data: Data) throws {
        let deflated = data.isEmpty ? nil : try? (data as NSData).compressed(using: .zlib) as Data
        let stored = deflated.map { $0.count < data.count } == true ? deflated! : data
        let name = Data(name.utf8)
        guard entries.count < Int(UInt16.max), let size = UInt32(exactly: data.count),
              let compressedSize = UInt32(exactly: stored.count), let start = UInt32(exactly: offset),
              name.count <= Int(UInt16.max) else { throw WriteError.tooLarge }
        let checksum = data.withUnsafeBytes { bytes in
            UInt32(crc32_z(0, bytes.bindMemory(to: Bytef.self).baseAddress, bytes.count))
        }
        let entry = Entry(name: name, method: stored.count < data.count ? 8 : 0, checksum: checksum,
                          compressedSize: compressedSize, size: size, offset: start)
        var header = Data()
        header.append(littleEndian: UInt32(0x0403_4b50))
        appendCommon(entry, to: &header)
        header.append(littleEndian: UInt16(0)) // extra field
        header.append(name)
        try write(header)
        try write(stored)
        entries.append(entry)
    }

    mutating func finish() throws {
        guard let start = UInt32(exactly: offset) else { throw WriteError.tooLarge }
        var directory = Data()
        for entry in entries {
            directory.append(littleEndian: UInt32(0x0201_4b50))
            directory.append(littleEndian: UInt16(20)) // version made by
            appendCommon(entry, to: &directory)
            directory.append(Data(count: 2 + 2 + 2 + 2 + 4)) // extra, comment, disk, attributes
            directory.append(littleEndian: entry.offset)
            directory.append(entry.name)
        }
        guard let size = UInt32(exactly: directory.count) else { throw WriteError.tooLarge }
        directory.append(littleEndian: UInt32(0x0605_4b50))
        directory.append(Data(count: 4)) // disk numbers
        directory.append(littleEndian: UInt16(entries.count))
        directory.append(littleEndian: UInt16(entries.count))
        directory.append(littleEndian: size)
        directory.append(littleEndian: start)
        directory.append(littleEndian: UInt16(0)) // comment
        try write(directory)
        try handle.synchronize()
    }

    /// The fields local headers and the central directory share, in order.
    private func appendCommon(_ entry: Entry, to data: inout Data) {
        data.append(littleEndian: UInt16(20)) // version needed: deflate
        data.append(littleEndian: UInt16(1 << 11)) // names are UTF-8
        data.append(littleEndian: entry.method)
        data.append(littleEndian: time)
        data.append(littleEndian: date)
        data.append(littleEndian: entry.checksum)
        data.append(littleEndian: entry.compressedSize)
        data.append(littleEndian: entry.size)
        data.append(littleEndian: UInt16(entry.name.count))
    }

    private mutating func write(_ data: Data) throws {
        try handle.write(contentsOf: data)
        offset += data.count
    }
}

private nonisolated extension Data {
    mutating func append<T: FixedWidthInteger>(littleEndian value: T) {
        Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
    }
}
