import CoreLocation
import Foundation
import Testing
@testable import ActivityMap

@MainActor
struct ActivityActionTests {
    @Test(arguments: [ActivityMapAPI.StreamSeriesType.distance, .time])
    func gpxIncludesSampledElevationAtItsOwnGPSCoordinates(basis: ActivityMapAPI.StreamSeriesType) throws {
        let activity = try StoredModelMapper.activity(Fixtures.activity())
        let summary = ElevationFixtures.summary(altitude: [0, -10, 123.4, 405.6], basis: basis)
        let cached = try GPXFixtures.cached(summary)
        let snapshot = ActivityGPX(activity: activity).includingSampledElevation(from: cached)
        let document = try GPXDocument(snapshot.data())
        #expect(snapshot.hasSampledElevation && snapshot.simplified)
        #expect(document.points.count == 4)
        #expect(document.elevations == [0, -10, 123.4, 405.6])
        #expect(document.points.map(\.latitude) == summary.latlng?.map { $0[0] })
        #expect(document.points.map(\.longitude) == summary.latlng?.map { $0[1] })
        #expect(document.text["src"]?.contains("sampled route with averaged elevation") == true)
        #expect(!document.elements.contains("time"), "Export must not invent recording timestamps")
    }

    @Test func elevationCannotBeAttachedToUnrelatedRouteVerticesOrInvalidSources() throws {
        let activity = try StoredModelMapper.activity(Fixtures.activity())
        let original = ActivityGPX(activity: activity)
        let cached = try GPXFixtures.cached()
        let wrongID = try GPXFixtures.cached(id: "2")
        let stale = CachedStreamSummary(dto: cached.dto, codec: cached.codec, algorithmVersion: 1, isCurrent: false, storedAt: .now)
        let unknownCodec = CachedStreamSummary(dto: cached.dto, codec: "unsupported", algorithmVersion: 1, isCurrent: true, storedAt: .now)
        let unknownVersion = CachedStreamSummary(dto: cached.dto, codec: cached.codec, algorithmVersion: 2, isCurrent: true, storedAt: .now)
        let staleState = try GPXFixtures.cached(state: "stale")
        let noGPS = try GPXFixtures.cached(ElevationFixtures.summary(locations: nil))
        let noAltitude = try GPXFixtures.cached(ElevationFixtures.summary(altitude: nil))
        let compact = try #require(cached.dto.summary)
        let malformed = ActivityMapAPI.CompactStreamSummary(codec: compact.codec, algorithmVersion: 1,
            basis: compact.basis, count: compact.count, time: compact.time, distance: compact.distance,
            altitude: "?", watts: nil, heartrate: nil, latlng: compact.latlng)
        let malformedDTO = ActivityMapAPI.ActivityCompactStreamSummary(owner: nil, activityID: cached.activityID,
            metadata: cached.metadata, summary: malformed, lastError: nil, nextRetryAt: nil)
        let badSamples = CachedStreamSummary(dto: malformedDTO, codec: cached.codec, algorithmVersion: 1, isCurrent: true, storedAt: .now)
        for source in [wrongID, stale, unknownCodec, unknownVersion, staleState, noGPS, noAltitude, badSamples] {
            let snapshot = original.includingSampledElevation(from: source)
            let document = try GPXDocument(snapshot.data())
            #expect(!snapshot.hasSampledElevation && !document.elements.contains("ele"))
            #expect(document.points.count == activity.coordinates.count)
            #expect(document.points[0].latitude == activity.coordinates[0].latitude)
        }
    }

    @Test(arguments: ["Afternoon ride", "Zürich & <Alps> \"ride\" 'été' 🚲", "A\u{0}B\u{1}C\tD\nE"])
    func gpxParsesEscapedUnicodeMetadataAndOrderedCoordinates(name: String) throws {
        var activity = try StoredModelMapper.activity(Fixtures.activity())
        activity.name = name
        activity.description = "Rain & sun <3 \"quotes\" 'apostrophes'\nGrüezi 🚲"
        let data = try ActivityGPX(activity: activity).data()
        let document = try GPXDocument(data)
        #expect(document.namespace == "http://www.topografix.com/GPX/1/1")
        #expect(document.version == "1.1" && document.creator == "ActivityMap")
        #expect(document.text["name"] == name.replacingOccurrences(of: "\u{0}", with: "").replacingOccurrences(of: "\u{1}", with: ""))
        #expect(document.text["desc"] == activity.description)
        #expect(document.points.count == activity.coordinates.count)
        for (point, coordinate) in zip(document.points, activity.coordinates) {
            #expect(abs(point.latitude - coordinate.latitude) < 0.00000001)
            #expect(abs(point.longitude - coordinate.longitude) < 0.00000001)
        }
        #expect(!document.elements.contains("time") && !document.elements.contains("ele"))
    }

    @Test(arguments: [1, 2])
    func shortTracksAndAntimeridianRemainValid(count: Int) throws {
        var activity = ActivityStoreSelectionTests.activity(1)
        activity.coordinates = Array([CLLocationCoordinate2D(latitude: 90, longitude: 180),
                                      CLLocationCoordinate2D(latitude: -90, longitude: -179.99999)].prefix(count))
        let document = try GPXDocument(ActivityGPX(activity: activity).data())
        #expect(document.points.count == count)
        #expect(document.points[0].latitude == 90 && document.points[0].longitude == -180)
    }

    @Test(arguments: ["detailed", "summary", "refresh_required", "invalid-detailed"])
    func exportsTheMappersBestAvailableGeometry(state: String) throws {
        let activity = try StoredModelMapper.activity(Fixtures.activity([
            "geometry_state": state == "invalid-detailed" ? "detailed" : state,
            "map_polyline": state == "invalid-detailed" ? "bad" : "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
            "map_summary_polyline": "??",
        ]))
        let snapshot = ActivityGPX(activity: activity)
        let document = try GPXDocument(snapshot.data())
        #expect(document.points.count == (state == "detailed" ? 3 : 1))
        #expect(snapshot.simplified == (state != "detailed"))
        #expect(document.text["src"]?.contains(state == "detailed" ? "detailed" : "simplified") == true)
    }

    @Test func noGPSAndInvalidPointsCannotProduceMisleadingFiles() throws {
        var activity = ActivityStoreSelectionTests.activity(1)
        activity.coordinates = []
        #expect(throws: ActivityGPX.ExportError.self) { try ActivityGPX(activity: activity).data() }
        for coordinate in [CLLocationCoordinate2D(latitude: .nan, longitude: 0),
                           CLLocationCoordinate2D(latitude: 0, longitude: .infinity),
                           CLLocationCoordinate2D(latitude: 91, longitude: 0),
                           CLLocationCoordinate2D(latitude: 0, longitude: -181)] {
            activity.coordinates = [CLLocationCoordinate2D(latitude: 0, longitude: 0), coordinate]
            #expect(throws: ActivityGPX.ExportError.self) { try ActivityGPX(activity: activity).data() }
        }
    }

    @Test(arguments: ["../../a\\b:c?*", "..", " / ", String(repeating: "山🚲", count: 200)])
    func filenamesAreSafeAndByteBounded(name: String) {
        let filename = ActivityGPX.filename(name)
        #expect(filename.hasSuffix(".gpx") && filename.utf8.count <= 124)
        #expect(!filename.contains("/") && !filename.contains("\\") && !filename.contains(":"))
        #expect(!filename.hasPrefix(".") && filename != ".gpx")
    }

    @Test func offlineFileLeasesAreUniqueAndRemovedAfterUse() throws {
        let snapshot = ActivityGPX(activity: try StoredModelMapper.activity(Fixtures.activity()))
        var first: ActivityGPXFile? = try snapshot.write()
        let second = try snapshot.write()
        let firstURL = try #require(first?.url)
        #expect(firstURL != second.url)
        #expect(try GPXDocument(Data(contentsOf: firstURL)).points.count == 3)
        first = nil
        #expect(!FileManager.default.fileExists(atPath: firstURL.deletingLastPathComponent().path))
        #expect(FileManager.default.fileExists(atPath: second.url.path))
    }

    @Test func cancellationAndDiskErrorsLeaveNoExportBehind() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let snapshot = ActivityGPX(activity: try StoredModelMapper.activity(Fixtures.activity()))
        let cancelled = Task { try snapshot.write(in: root) }
        cancelled.cancel()
        await #expect(throws: CancellationError.self) { try await cancelled.value }
        #expect(try FileManager.default.contentsOfDirectory(atPath: root.path).isEmpty)
        let blocked = root.appendingPathComponent("not-a-directory")
        try Data().write(to: blocked)
        #expect(throws: (any Error).self) { try snapshot.write(in: blocked) }
        #expect(try FileManager.default.contentsOfDirectory(atPath: root.path) == ["not-a-directory"])
    }

    @Test func stravaPreservesFullIDAndUsesBrowserFallbackOnlyWhenNeeded() async throws {
        let id = 9_007_199_254_740_993
        var attempts: [(URL, Bool)] = []
        try await StravaActivityLink.open(activityID: id) { url, universalOnly in
            attempts.append((url, universalOnly)); return !universalOnly
        }
        #expect(attempts.count == 2 && attempts[0].1 && !attempts[1].1)
        #expect(attempts.allSatisfy { $0.0.absoluteString == "https://www.strava.com/activities/9007199254740993" })
        attempts = []
        try await StravaActivityLink.open(activityID: id) { url, universalOnly in
            attempts.append((url, universalOnly)); return true
        }
        #expect(attempts.count == 1 && attempts[0].1)
    }

    @Test func sharedGPXExportAndRoutePredicateParityFixtures() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appending(path: "shared/parity/gpx-export.v1.json")
        let fixture = try JSONDecoder().decode(GPXParityFixture.self, from: Data(contentsOf: url))
        #expect(fixture.cases.count >= 10)

        for entry in fixture.cases {
            var overrides: [String: Any] = [
                "id": entry.activity.id,
                "name": entry.activity.name,
                "geometry_state": entry.activity.geometryState,
                "map_polyline": entry.activity.mapPolyline ?? NSNull(),
                "map_summary_polyline": entry.activity.mapSummaryPolyline ?? NSNull(),
            ]
            if let description = entry.activity.description { overrides["description"] = description }
            let activity = try StoredModelMapper.activity(Fixtures.activity(overrides))
            let store = ActivityStore(activities: [activity])
            #expect(store.canShowOnMap(activity.id) == entry.expected.canShowOnMap, "\(entry.id): can_show_on_map")

            let cached: CachedStreamSummary? = try entry.cachedSummary.map { raw in
                let metadata = try ActivityMapAPI.makeDecoder().decode(
                    ActivityMapAPI.StreamMetadata.self,
                    from: Data(StreamFixtures.metadataJSON(state: raw.state).utf8))
                let compact = ActivityMapAPI.CompactStreamSummary(
                    codec: raw.summary.codec,
                    algorithmVersion: raw.summary.algorithmVersion,
                    basis: raw.summary.basis.flatMap(ActivityMapAPI.StreamSeriesType.init(rawValue:)),
                    count: raw.summary.count,
                    time: raw.summary.time,
                    distance: raw.summary.distance,
                    altitude: raw.summary.altitude,
                    watts: nil,
                    heartrate: nil,
                    latlng: raw.summary.latlng)
                let dto = ActivityMapAPI.ActivityCompactStreamSummary(
                    owner: nil, activityID: raw.activityID, metadata: metadata,
                    summary: compact, lastError: nil, nextRetryAt: nil)
                return CachedStreamSummary(
                    dto: dto, codec: raw.codec, algorithmVersion: raw.algorithmVersion,
                    isCurrent: raw.isCurrent, storedAt: Date().addingTimeInterval(-30 * 86400))
            }

            let source = ActivityGPXExportSource(snapshot: ActivityGPX(activity: activity), summary: cached)
            let prepared = ActivityGPXExportAvailability.prepare(source)
            #expect(prepared.canExport == entry.expected.canExport, "\(entry.id): can_export")

            let resolvedSource: String = if !prepared.canExport {
                "none"
            } else if prepared.snapshot?.hasSampledElevation == true {
                "sampled_elevation"
            } else if prepared.snapshot?.simplified == false {
                "detailed"
            } else {
                "summary"
            }
            #expect(resolvedSource == entry.expected.source, "\(entry.id): source")
            #expect((prepared.snapshot?.hasSampledElevation ?? false) == entry.expected.hasElevation, "\(entry.id): has_elevation")

            guard entry.expected.canExport else {
                if let snapshot = prepared.snapshot {
                    #expect(throws: ActivityGPX.ExportError.self) { try snapshot.data() }
                }
                continue
            }

            let snapshot = try #require(prepared.snapshot)
            let document = try GPXDocument(snapshot.data())
            #expect(document.points.count == entry.expected.points.count, "\(entry.id): point count")
            #expect(document.pointElevations.count == entry.expected.points.count, "\(entry.id): elevation count")
            for (index, expectedPoint) in entry.expected.points.enumerated() {
                let expectedLat = try #require(expectedPoint[0])
                let expectedLon = try #require(expectedPoint[1])
                let expectedEle = expectedPoint[2]
                let got = document.points[index]
                let gotEle = document.pointElevations[index]
                #expect(abs(got.latitude - expectedLat) < 1e-5, "\(entry.id)[\(index)] lat")
                #expect(abs(got.longitude - expectedLon) < 1e-5, "\(entry.id)[\(index)] lon")
                if let expectedEle {
                    let actualEle = try #require(gotEle, "\(entry.id)[\(index)] expected elevation")
                    #expect(abs(actualEle - expectedEle) < 0.1, "\(entry.id)[\(index)] ele")
                } else {
                    #expect(gotEle == nil, "\(entry.id)[\(index)] expected no elevation")
                }
            }
        }
    }

    @Test func stravaReportsFailureAndCancellationDoesNotOpenBrowser() async throws {
        await #expect(throws: StravaActivityLink.OpenError.self) {
            try await StravaActivityLink.open(activityID: 1) { _, _ in false }
        }
        #expect(throws: StravaActivityLink.OpenError.self) { try StravaActivityLink.url(activityID: 0) }
        var attempts = 0
        let cancelled = Task {
            try await StravaActivityLink.open(activityID: 1) { _, _ in attempts += 1; return false }
        }
        cancelled.cancel()
        await #expect(throws: CancellationError.self) { try await cancelled.value }
        #expect(attempts == 0)
    }
}

nonisolated enum GPXFixtures {
    static func cached(_ summary: ActivityMapAPI.StreamSummary = ElevationFixtures.summary(),
                       id: String = StreamFixtures.activityID, state: String = "current") throws -> CachedStreamSummary {
        let metadata = try ActivityMapAPI.makeDecoder().decode(ActivityMapAPI.StreamMetadata.self,
            from: Data(StreamFixtures.metadataJSON(state: state).utf8))
        let dto = ActivityMapAPI.ActivityCompactStreamSummary(owner: nil, activityID: id, metadata: metadata,
            summary: try CompactStreamCodec.encode(summary), lastError: nil, nextRetryAt: nil)
        return CachedStreamSummary(dto: dto, codec: "polyline-v1", algorithmVersion: 1, isCurrent: true,
                                   storedAt: Date().addingTimeInterval(-40 * 86400))
    }
}

nonisolated private struct GPXParityFixture: Decodable {
    struct Case: Decodable {
        struct ActivityInput: Decodable {
            let id: String
            let name: String
            let description: String?
            let geometryState: String
            let mapPolyline: String?
            let mapSummaryPolyline: String?
            enum CodingKeys: String, CodingKey {
                case id, name, description
                case geometryState = "geometry_state"
                case mapPolyline = "map_polyline"
                case mapSummaryPolyline = "map_summary_polyline"
            }
        }
        struct CachedSummaryInput: Decodable {
            struct CompactInput: Decodable {
                let codec: String
                let algorithmVersion: Int
                let basis: String?
                let count: Int
                let time: String?
                let distance: String?
                let altitude: String?
                let latlng: String?
                enum CodingKeys: String, CodingKey {
                    case codec, basis, count, time, distance, altitude, latlng
                    case algorithmVersion = "algorithm_version"
                }
            }
            let activityID: String
            let state: String
            let isCurrent: Bool
            let codec: String
            let algorithmVersion: Int
            let summary: CompactInput
            enum CodingKeys: String, CodingKey {
                case state, codec, summary
                case activityID = "activity_id"
                case isCurrent = "is_current"
                case algorithmVersion = "algorithm_version"
            }
        }
        struct Expected: Decodable {
            let canExport: Bool
            let canShowOnMap: Bool
            let hasElevation: Bool
            let source: String
            let points: [[Double?]]
            enum CodingKeys: String, CodingKey {
                case source, points
                case canExport = "can_export"
                case canShowOnMap = "can_show_on_map"
                case hasElevation = "has_elevation"
            }
        }
        let id: String
        let activity: ActivityInput
        let cachedSummary: CachedSummaryInput?
        let expected: Expected
        enum CodingKeys: String, CodingKey {
            case id, activity, expected
            case cachedSummary = "cached_summary"
        }
    }
    let version: Int
    let cases: [Case]
}

nonisolated private final class GPXDocument: NSObject, XMLParserDelegate {
    struct Point { let latitude: Double; let longitude: Double }
    var namespace: String?
    var version: String?
    var creator: String?
    var elements = Set<String>()
    var text: [String: String] = [:]
    var points: [Point] = []
    var elevations: [Double] = []
    var pointElevations: [Double?] = []
    private var current = ""

    init(_ data: Data) throws {
        super.init()
        let parser = XMLParser(data: data)
        parser.shouldProcessNamespaces = true
        parser.delegate = self
        guard parser.parse() else { throw parser.parserError ?? CocoaError(.fileReadCorruptFile) }
    }
    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?,
                qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        elements.insert(elementName); current = elementName
        if elementName == "gpx" { namespace = namespaceURI; version = attributeDict["version"]; creator = attributeDict["creator"] }
        if elementName == "trkpt", let lat = attributeDict["lat"].flatMap(Double.init), let lon = attributeDict["lon"].flatMap(Double.init) {
            points.append(Point(latitude: lat, longitude: lon))
            pointElevations.append(nil)
        }
    }
    func parser(_ parser: XMLParser, foundCharacters string: String) {
        if ["name", "desc", "src", "ele"].contains(current) { text[current, default: ""] += string }
    }
    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        if elementName == "ele" {
            if let value = text["ele"].flatMap(Double.init) {
                elevations.append(value)
                if !pointElevations.isEmpty { pointElevations[pointElevations.count - 1] = value }
            }
            text["ele"] = nil
        }
        current = ""
    }
}
