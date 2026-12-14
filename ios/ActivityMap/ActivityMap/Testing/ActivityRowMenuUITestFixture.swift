#if DEBUG
import SwiftUI
import UIKit

/// Production shell for the native row-menu journeys, without an account,
/// network, MapTiler style or persistent library. It reproduces the state the
/// app-hosted `rowContextMenuEditsAndSharesWithoutChangingFocus` test expected:
/// two selected activities, activity 2 as the active map route, and the
/// requested surface plus Combine mode. Real long presses, the actual edit form
/// and the native GPX share sheet remain the subject under test.
struct ActivityRowMenuUITestFixture: View {
    @State private var fixture: ActivityRowMenuUITestState

    init() {
        let arguments = ProcessInfo.processInfo.arguments
        let surface = arguments.first { $0.hasPrefix("--row-menu-surface=") }?
            .components(separatedBy: "=").last ?? "map"
        let combining = arguments.contains("--row-menu-combine")
        _fixture = State(initialValue: ActivityRowMenuUITestState(surface: surface, combining: combining))
    }

    var body: some View {
        AppShell(store: fixture.store, mapPicker: fixture.picker)
            .environment(\.mapStyleOverride, MapStyle(json:
                ##"{"version":8,"sources":{},"layers":[{"id":"background","type":"background","paint":{"background-color":"#e5e8df"}}]}"##))
            .background(ActivityRowMenuRootProbe { fixture.root = $0 }.frame(width: 0, height: 0))
            .task {
                while !Task.isCancelled {
                    fixture.sample()
                    do { try await Task.sleep(for: .milliseconds(100)) }
                    catch { return }
                }
            }
    }
}

/// The app-hosted accessibility traversal cannot observe SwiftUI's tree on
/// iOS 27. File and presentation telemetry stays readable from the automation
/// runner while UIKit correctly hides background accessibility during sharing.
@MainActor @Observable
private final class ActivityRowMenuUITestState {
    let store: ActivityStore
    let picker: RoutePicker
    var diagnostics = "{}"
    @ObservationIgnored weak var root: UIViewController?
    @ObservationIgnored private let baseline: Set<URL>
    @ObservationIgnored private let diagnosticsPath =
        ProcessInfo.processInfo.environment["ACTIVITYMAP_ROW_MENU_DIAGNOSTICS_PATH"]

    struct Diagnostics: Codable {
        let selection: [Int]
        let activeID: Int
        let inspectedID: Int
        let detailID: Int
        let detent: Int
        let selectedTab: String
        let resultsPresented: Bool
        let pendingMapRequest: Bool
        let exports: Int
        let hasActivity1GPX: Bool
        let sharePresented: Bool
        let presenterFound: Bool
        let presenterInWindow: Bool
        let presenterHasShareController: Bool
        let controllerCount: Int
        let presentedCount: Int
    }

    init(surface: String, combining: Bool) {
        let date = Date(timeIntervalSince1970: 1_700_000_000)
        let activities = (1...2).map { id in
            Activity(id: id, name: "Activity \(id)", sportType: .ride, startDate: date,
                     startDateLocal: date, timezone: "UTC", distance: 1000, movingTime: 600,
                     elapsedTime: 600, totalElevationGain: 10, averageSpeed: 2, commute: false,
                     coordinates: [.init(latitude: 46, longitude: 8), .init(latitude: 46.01, longitude: 8.01)])
        }
        let store = ActivityStore(activities: activities, listPresentation: ActivityListPresentation(defaults: nil))
        // Offline users may draft, so the real Edit command stays enabled.
        store.activityEditing = ActivityEditingService()
        store.selectedTab = surface == "map" ? .map : .list
        store.replaceSelection(with: [1, 2])
        store.activate(2)
        store.setCombine(combining)
        let picker = RoutePicker()
        picker.reconcile(with: store)
        self.store = store
        self.picker = picker
        baseline = (try? Self.directories()) ?? []
    }

    func sample() {
        do {
            let directories = try Self.directories().subtracting(baseline)
            let files = try directories
                .flatMap { try FileManager.default.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil) }
                .filter { $0.pathExtension == "gpx" }
            let xml = try files.map { try String(contentsOf: $0, encoding: .utf8) }.joined()
            let presenter = root.flatMap(Self.sharePresenter)
            let share = presenter?.activityController
            let presented = share?.presentingViewController != nil && share?.isBeingPresented == false
                && share?.isBeingDismissed == false
            let presentedCount = root.map(Self.presentedCount) ?? 0
            let state = Diagnostics(
                selection: store.selectedActivityIDs.sorted(),
                activeID: store.activeActivityID ?? -1,
                inspectedID: store.inspectedActivityID ?? -1,
                detailID: picker.detailID ?? -1,
                detent: picker.detent.rawValue,
                selectedTab: store.selectedTab.title.lowercased(),
                resultsPresented: picker.isPresented,
                pendingMapRequest: store.mapContext.pendingRequest != nil,
                exports: directories.count,
                hasActivity1GPX: files.contains { $0.lastPathComponent == "Activity-1.gpx" }
                    && xml.contains("<name>Activity 1</name>"),
                sharePresented: presented,
                presenterFound: presenter != nil,
                presenterInWindow: presenter?.viewIfLoaded?.window != nil,
                presenterHasShareController: share != nil,
                controllerCount: root.map(Self.controllerCount) ?? 0,
                presentedCount: presentedCount)
            let data = try JSONEncoder().encode(state)
            diagnostics = String(decoding: data, as: UTF8.self)
            if let diagnosticsPath { try data.write(to: URL(fileURLWithPath: diagnosticsPath), options: .atomic) }
        } catch {
            diagnostics = "{\"error\":\(String(describing: error))}"
        }
    }

    private static func sharePresenter(_ controller: UIViewController) -> ActivityGPXSharePresenter.Controller? {
        let presenters = allControllers(controller).compactMap { $0 as? ActivityGPXSharePresenter.Controller }
        // Every row owns a presenter; the exported row is the one with a share
        // controller, not necessarily the first row in the hierarchy.
        return presenters.first { $0.activityController != nil } ?? presenters.first
    }

    private static func controllerCount(_ controller: UIViewController) -> Int {
        allControllers(controller).count
    }

    private static func presentedCount(_ controller: UIViewController) -> Int {
        allControllers(controller).filter { $0.presentingViewController != nil }.count
    }

    private static func allControllers(_ controller: UIViewController) -> [UIViewController] {
        var seen: Set<ObjectIdentifier> = []
        func visit(_ controller: UIViewController) -> [UIViewController] {
            guard seen.insert(ObjectIdentifier(controller)).inserted else { return [] }
            return [controller] + controller.children.flatMap(visit)
                + (controller.presentedViewController.map(visit) ?? [])
        }
        return visit(controller)
    }

    private static func directories() throws -> Set<URL> {
        Set(try FileManager.default.contentsOfDirectory(at: FileManager.default.temporaryDirectory,
            includingPropertiesForKeys: nil).filter { $0.lastPathComponent.hasPrefix("activitymap-gpx-") })
    }
}

private struct ActivityRowMenuRootProbe: UIViewControllerRepresentable {
    var update: (UIViewController) -> Void
    func makeUIViewController(context: Context) -> Controller { Controller(update: update) }
    func updateUIViewController(_ controller: Controller, context: Context) { controller.update = update }
    final class Controller: UIViewController {
        var update: (UIViewController) -> Void
        init(update: @escaping (UIViewController) -> Void) { self.update = update; super.init(nibName: nil, bundle: nil) }
        required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
        override func loadView() { view = UIView(); view.isUserInteractionEnabled = false }
        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            if let root = view.window?.rootViewController { update(root) }
        }
    }
}
#endif
