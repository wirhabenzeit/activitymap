import MapLibre
import Observation
import SwiftUI
import Testing
import UIKit
import Vision
@testable import ActivityMap

extension RenderedRoutePickingTests {
    // The hosted SwiftUI accessibility traversal cannot see this surface on
    // iOS 27: even with visible rows it exposes no element or custom action.
    // ActivityMapUITests/ActivityRowMenuUITests now owns the real long-press
    // Edit and Export GPX journeys on the List in both Combine modes,
    // including the pressed row, active route, selection and cleanup checks.
    // See docs/validation/native-row-menu-2026-12-14.md.

    @Test(arguments: ["light", "dark"])
    func nativeMapSheetShowsColorsBehindItsBackground(appearance: String) async throws {
        let store = ActivityStore(activities: (1...2).map { ActivityStoreSelectionTests.activity($0) })
        store.replaceSelection(with: [1, 2])
        let picker = RoutePicker()
        let host = try ListHarness(root: MapResultsContainer(picker: picker, store: store,
            size: CGSize(width: 390, height: 844), topInset: 0, bottomInset: 34, largeText: false),
            size: CGSize(width: 390, height: 844))
        host.window.overrideUserInterfaceStyle = appearance == "dark" ? .dark : .light
        defer { host.host.dismiss(animated: false); host.close() }
        picker.reviewSelection(store: store)
        try await listWait { host.host.presentedViewController?.sheetPresentationController != nil }
        let controller = try #require(host.host.presentedViewController)
        try await listWait { controller.transitionCoordinator == nil }
        if #available(iOS 26.1, *) {
            #expect(controller.presentationController?.backgroundEffect is UIBlurEffect)
        }
        let panel = try #require(controller.presentationController?.presentedView)
        let frame = panel.convert(panel.bounds, to: host.window)
        // Empty chart/list space samples the sheet, without text or selection tint.
        let sample = CGRect(x: frame.midX - 20, y: frame.minY + frame.height * 0.75, width: 40, height: 40)
        let directory = URL(fileURLWithPath: "/private/tmp/activitymap-frosted-sheet-review")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var colors: [[UInt8]] = []
        for (name, backdrop) in [("red", UIColor.systemRed), ("blue", UIColor.systemBlue)] {
            host.host.view.backgroundColor = backdrop
            try await Task.sleep(for: .milliseconds(350))
            let image = UIGraphicsImageRenderer(bounds: host.window.bounds).image { _ in
                host.window.drawHierarchy(in: host.window.bounds, afterScreenUpdates: true)
            }
            try image.pngData()?.write(to: directory.appendingPathComponent("\(appearance)-\(name).png"))
            let crop = try #require(image.cgImage?.cropping(to: sample.applying(
                CGAffineTransform(scaleX: image.scale, y: image.scale))))
            var rgba = [UInt8](repeating: 0, count: 4)
            let context = try #require(CGContext(data: &rgba, width: 1, height: 1, bitsPerComponent: 8,
                bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue))
            context.draw(crop, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            colors.append(rgba)
        }
        #expect(Int(colors[0][0]) > Int(colors[1][0]) + 12
                && Int(colors[1][2]) > Int(colors[0][2]) + 12,
                "The native sheet must transmit the backdrop's color in \(appearance), rather than cover it: \(colors)")
        // Opt-in manual simulator review dispatches real pointer presses, which
        // accessibilityActivate() cannot reproduce for system sheet effects.
        if appearance == "light", ProcessInfo.processInfo.environment["ACTIVITYMAP_NATIVE_TOUCH_REVIEW"] == "1" {
            print("NATIVE_TOUCH_REVIEW_READY")
            try await Task.sleep(for: .seconds(90))
        }
    }

    @Test(arguments: ["phone", "small-phone", "combine", "dark", "large-text", "tablet", "no-gps"])
    func mapResultActivationStaysSeparateFromDetailsAndSelection(variant: String) async throws {
        #expect(UIImage(systemName: "point.bottomleft.forward.to.point.topright.scurvepath") != nil)
        let names = ["Geltendorf - Winterthur", "Sontheim - Zürich", "Morning Ride",
                     "Zurich - Munich", "Zürich - Gabelbach", "Landsberg - Winterthur"]
        var activities = (1...6).map { ActivityStoreSelectionTests.activity($0, route: variant != "no-gps" || $0 != 6) }
        for i in activities.indices {
            activities[i].name = names[5 - i]
            activities[i].sportType = .ride
            activities[i].distance = 234100
            activities[i].elapsedTime = 32340
            activities[i].totalElevationGain = 2730
        }
        let store = ActivityStore(activities: activities)
        store.replaceSelection(with: Array(1...6))
        store.activate(3)
        store.inspect(1)
        store.setCombine(variant == "combine")
        let picker = RoutePicker()
        picker.reviewSelection(store: store)
        picker.showResults()
        let width: CGFloat = variant == "small-phone" ? 320 : variant == "tablet" ? 520 : 390
        let host = try ListHarness(root: RoutePickerSheet(picker: picker, store: store, isSidePanel: variant == "tablet")
            .environment(\.dynamicTypeSize, variant == "large-text" ? .accessibility3 : .large)
            .environment(\.colorScheme, variant == "dark" ? .dark : .light),
            size: CGSize(width: width, height: variant == "large-text" ? 900 : 600))
        defer { host.close() }
        try await Task.sleep(for: .milliseconds(150))
        try host.save("route-activation-\(variant)-initial")
        let activationLabel = "Make active: \(activities[5].name)"
        try await listWait { host.accessibilityElement(label: activationLabel) != nil }
        let selection = store.selectedActivityIDs
        let camera = store.mapContext.camera
        let detent = picker.detent
        let button = try #require(host.accessibilityElement(label: activationLabel))
        let frame = button.accessibilityFrame
        #expect(frame.width >= 43.99 && frame.height >= 43.99, "The 44-point target must survive screen-coordinate rounding: \(frame)")
        let rowLabel = "Details for \(activities[5].name)"
        let row = try #require(host.accessibilityElement(label: rowLabel))
        #expect(row.accessibilityFrame.maxX <= frame.minX, "Detail/selection and activation targets must not overlap")
        #expect(button.accessibilityActivate())
        try await listWait { store.activeActivityID == 6 }
        picker.reconcile(with: store)
        #expect(picker.detailID == nil && picker.detent == detent)
        #expect(store.selectedActivityIDs == selection && store.inspectedActivityID == 1)
        #expect(store.mapContext.camera.center.latitude == camera.center.latitude
                && store.mapContext.camera.center.longitude == camera.center.longitude
                && store.mapContext.camera.zoom == camera.zoom && store.mapContext.camera.bearing == camera.bearing
                && store.mapContext.camera.pitch == camera.pitch && store.mapContext.camera.padding == camera.padding)
        #expect(store.mapContext.pendingRequest == nil)
        try await Task.sleep(for: .milliseconds(100))
        try host.save("route-activation-\(variant)")

        try await listWait { host.accessibilityElement(label: "Fit route") != nil }
        let fitRoute = try #require(host.accessibilityElement(label: "Fit route"))
        if variant == "no-gps" {
            #expect(fitRoute.accessibilityTraits.contains(.notEnabled), "An active GPS-less activity cannot be fitted")
        } else {
            #expect(fitRoute.accessibilityActivate())
            let request = try #require(store.mapContext.pendingRequest)
            #expect(request.action == .fitActivity(6), "Fit must frame the active route while results stay open")
            store.mapContext.consume(request)
            #expect(picker.detailID == nil && store.selectedActivityIDs == selection)
        }

        // Switching modes must retain the target; pressing the active symbol clears focus.
        store.setCombine(!store.isCombining)
        let deactivationLabel = "Deactivate: \(activities[5].name)"
        try await listWait { host.accessibilityElement(label: deactivationLabel) != nil }
        let switched = try #require(host.accessibilityElement(label: deactivationLabel))
        #expect(abs(switched.accessibilityFrame.minX - frame.minX) < 1)
        #expect(switched.accessibilityActivate())
        try await listWait { store.activeActivityID == nil }
        picker.reconcile(with: store)
        #expect(store.selectedActivityIDs == selection && picker.detailID == nil && picker.detent == detent)
        #expect(store.inspectedActivityID == 1 && store.mapContext.pendingRequest == nil)
        try await listWait { host.accessibilityElement(label: "Fit selection") != nil }
        let fitSelection = try #require(host.accessibilityElement(label: "Fit selection"))
        #expect(!fitSelection.accessibilityTraits.contains(.notEnabled))
        #expect(fitSelection.accessibilityActivate())
        let selectionRequest = try #require(store.mapContext.pendingRequest)
        #expect(selectionRequest.action == .fitSelection)
        store.mapContext.consume(selectionRequest)

        try await listWait { host.accessibilityElement(label: activationLabel) != nil }
        #expect(try #require(host.accessibilityElement(label: activationLabel)).accessibilityActivate())
        try await listWait { store.activeActivityID == 6 }

        store.setCombine(false)
        try await listWait { host.accessibilityElement(label: "Details for \(activities[5].name)") != nil }
        let details = try #require(host.accessibilityElement(label: "Details for \(activities[5].name)"))
        #expect(details.accessibilityActivate())
        try await listWait { picker.detailID == 6 }
        #expect(store.activeActivityID == 6 && store.selectedActivityIDs == selection)
        picker.showResults()
        store.setCombine(true)
        try await listWait { host.accessibilityElement(label: "Deselect \(activities[5].name)") != nil }
        let member = try #require(host.accessibilityElement(label: "Deselect \(activities[5].name)"))
        #expect(member.accessibilityActivate())
        try await listWait { !store.selectedActivityIDs.contains(6) }
        picker.reconcile(with: store)
        #expect(store.selectedActivityIDs == selection.subtracting([6]) && picker.detailID == nil)
        #expect(store.inspectedActivityID == 1 && store.mapContext.pendingRequest == nil)
    }

    @Test(arguments: ["light", "dark"])
    func inspectionAndSelectionHaveIndependentRowFeedback(appearance: String) async throws {
        let store = ActivityStore(activities: (1...4).map { ActivityStoreSelectionTests.activity($0, route: false) },
                                  listPresentation: ActivityListPresentation(defaults: nil))
        store.selectedTab = .list
        store.replaceSelection(with: [2, 3])
        let host = try ListHarness(root: NavigationStack { ListScreen(store: store) }
            .environment(\.horizontalSizeClass, .regular)
            .environment(\.colorScheme, appearance == "dark" ? .dark : .light),
            size: CGSize(width: 834, height: 1194))
        defer { host.close() }
        try await listWait { host.descendants(of: UICollectionView.self).first?.visibleCells.count == 4 }
        store.inspect(1)
        try await Task.sleep(for: .milliseconds(250))
        let values = host.accessibilityValues()
        #expect(values.contains { $0.contains("Inspected. Not selected") })
        #expect(values.contains { $0.contains("Not inspected. Selected") })
        #expect(values.contains { $0.contains("Not inspected. Not selected") })
        try host.save("row-feedback-\(appearance)-inspected")
        store.inspect(3)
        try await Task.sleep(for: .milliseconds(200))
        #expect(host.accessibilityValues().contains { $0.contains("Inspected. Selected") })
        #expect(store.selectedActivityIDs == [2, 3], "Inspection never changes selection")
        try host.save("row-feedback-\(appearance)-both")
        store.dismissInspection()
        try await Task.sleep(for: .milliseconds(200))
        #expect(!host.accessibilityValues().contains { $0.contains("Inspected.") })
        #expect(store.selectedActivityIDs == [2, 3])
    }

    @Test func filtersAndSettingsStackOverNativeMapSheet() async throws {
        let store = ActivityStore(activities: try GalleryLibrary.load().activities)
        store.selectedTab = .map
        store.replaceSelection(with: Array(store.activities.prefix(2).map(\.id)))
        let picker = RoutePicker()
        let sheets = BrowseSheetPresentation()
        let host = try ListHarness(root: AppShell(store: store, mapPicker: picker, sheets: sheets)
            .environment(\.horizontalSizeClass, .compact)
            .environment(\.mapStyleOverride, MapStyle(json: Self.listOfflineStyle)),
            size: CGSize(width: 390, height: 844))
        defer { host.close() }
        try await Task.sleep(for: .milliseconds(200))
        picker.reviewSelection(store: store)
        try await listWait { sheets.mapResultsPresented }
        let selection = store.selectedActivityIDs
        // Presented by the results sheet itself, so it opens at once instead of
        // waiting for the results to fade out (device review, 2026-10-06).
        let stacked = { host.host.presentedViewController?.presentedViewController != nil }
        sheets.showsFilters = true
        try await listWait { stacked() }
        #expect(sheets.mapResultsPresented && !sheets.shellSheetPresented, "Filters stack over the map results")
        store.searchText = "Ride"
        sheets.showsFilters = false
        try await listWait { !stacked() }
        #expect(sheets.mapResultsPresented && store.selectedActivityIDs == selection && picker.isPresented)
        sheets.accountDestination = .about
        try await listWait { stacked() }
        #expect(sheets.mapResultsPresented, "Settings stack over the map results")
        sheets.accountDestination = nil
        try await listWait { !stacked() && sheets.mapResultsPresented }
    }

    @Test func nativeMapSheetUsesStableHeightAndRetainsPaging() async throws {
        let store = ActivityStore(activities: try GalleryLibrary.load().activities)
        store.selectedTab = .map
        store.replaceSelection(with: Array(store.activities.prefix(2).map(\.id)))
        let picker = RoutePicker()
        let host = try ListHarness(root: MapResultsContainer(picker: picker, store: store,
            size: CGSize(width: 390, height: 844), topInset: 0, bottomInset: 34, largeText: false),
            size: CGSize(width: 390, height: 844))
        defer { host.close() }
        try await Task.sleep(for: .milliseconds(150))
        #expect(host.host.presentedViewController == nil)
        picker.reviewSelection(store: store)
        try await listWait { host.host.presentedViewController?.sheetPresentationController != nil }
        let controller = try #require(host.host.presentedViewController)
        let sheet = try #require(controller.sheetPresentationController)
        #expect(sheet.selectedDetentIdentifier != .large, "Initial presentation must start at the middle stop")
        var animatedEntrance = controller.transitionCoordinator?.isAnimated == true
        for _ in 0..<8 {
            animatedEntrance = animatedEntrance || controller.transitionCoordinator?.isAnimated == true
            let height = controller.presentationController?.presentedView?.layer.presentation()?.bounds.height
                ?? controller.view.bounds.height
            #expect(height < 520, "Entrance must not animate down from full height: \(height)")
            try await Task.sleep(for: .milliseconds(30))
        }
        #expect(animatedEntrance, "Opening selection must use an animated native presentation")
        try await Task.sleep(for: .milliseconds(400))
        let image = UIGraphicsImageRenderer(bounds: host.window.bounds).image { _ in
            host.window.drawHierarchy(in: host.window.bounds, afterScreenUpdates: true)
        }
        try image.pngData()?.write(to: URL(fileURLWithPath: "/tmp/native-map-two-routes.png"))
        #expect(sheet.detents.count == 3)
        #expect(sheet.largestUndimmedDetentIdentifier != nil, "Map remains interactive behind the sheet")
        picker.detent = .expanded
        try await Task.sleep(for: .milliseconds(300))
        #expect(sheet.selectedDetentIdentifier == .large)
        let first = try #require(picker.candidateIDs.first)
        picker.showDetail(first, store: store)
        try await Task.sleep(for: .milliseconds(300))
        #expect(host.host.presentedViewController === controller)
        #expect(sheet.selectedDetentIdentifier == .large, "Inspection respects manual expansion")
        picker.showResults()
        store.selectedTab = .list
        try await listWait { host.host.presentedViewController == nil }
        #expect(picker.isPresented, "Tab changes retain the map selection")
    }

    @Test(arguments: [375.0, 390.0, 402.0])
    func compactMetricPairsRetainTableColumns(width: Double) async throws {
        let presentation = ActivityListPresentation(defaults: nil)
        #expect(ActivityTableLayout.supports(presentation.settings, typeSize: .large, availableWidth: width))
        presentation.settings.visibleMetrics = [.distance, .averageSpeed]
        #expect(ActivityTableLayout.supports(presentation.settings, typeSize: .large, availableWidth: width))
        let store = ActivityStore(activities: try GalleryLibrary.load().activities, listPresentation: presentation)
        store.selectedTab = .list
        let host = try ListHarness(root: NavigationStack { ListScreen(store: store) },
                                  size: CGSize(width: width, height: 844))
        defer { host.close() }
        try await Task.sleep(for: .milliseconds(300))
        try host.save("list-distance-speed-\(Int(width))")
        presentation.settings.visibleMetrics = [.distance, .elapsedTime, .elevationGain, .averageSpeed]
        #expect(!ActivityTableLayout.supports(presentation.settings, typeSize: .large, availableWidth: width))
        presentation.settings.visibleMetrics = [.distance, .averageSpeed]
        #expect(!ActivityTableLayout.supports(presentation.settings, typeSize: .accessibility3, availableWidth: width))
        presentation.settings.width = .details
        #expect(!ActivityTableLayout.supports(presentation.settings, typeSize: .large, availableWidth: width))
    }

    @Test func listDisplaySheetSurvivesColumnLayoutChanges() async throws {
        let presentation = ActivityListPresentation(defaults: nil)
        let store = ActivityStore(activities: [ActivityStoreSelectionTests.activity(1)], listPresentation: presentation)
        store.selectedTab = .list
        presentation.displayOpen = true
        let host = try ListHarness(root: NavigationStack {
            ListScreen(store: store)
        }, size: CGSize(width: 390, height: 844))
        defer { host.close() }
        try await listWait { host.host.presentedViewController != nil }
        let sheet = try #require(host.host.presentedViewController)
        #expect(ActivityTableLayout.supports(presentation.settings, typeSize: .large))
        presentation.settings.visibleMetrics.insert(.maxPower)
        try await Task.sleep(for: .milliseconds(400))
        #expect(!ActivityTableLayout.supports(presentation.settings, typeSize: .large))
        #expect(host.host.presentedViewController === sheet, "Changing header branch must retain the open display sheet")
        presentation.settings.visibleMetrics = []
        try await Task.sleep(for: .milliseconds(200))
        #expect(host.host.presentedViewController === sheet)
        presentation.settings.visibleMetrics = [.distance, .elapsedTime, .elevationGain]
        try await Task.sleep(for: .milliseconds(200))
        #expect(ActivityTableLayout.supports(presentation.settings, typeSize: .large))
        #expect(host.host.presentedViewController === sheet, "Restoring table columns must retain the same sheet")
        presentation.settings.width = .details
        try await Task.sleep(for: .milliseconds(200))
        #expect(host.host.presentedViewController === sheet)
    }

    @Test func listControlsAndInspectionSurviveMapRoundTripWithLazyLargeResults() async throws {
        let presentation = ActivityListPresentation(defaults: nil)
        presentation.settings.sort = .init(field: .id, direction: .ascending)
        presentation.settings.visibleMetrics = [.distance, .elapsedTime, .elevationGain, .maxPower]
        presentation.settings.density = .compact
        let store = ActivityStore(activities: (1...2000).map { ActivityStoreSelectionTests.activity($0) },
                                  listPresentation: presentation)
        store.selectedTab = .list
        let host = try ListHarness(root: NavigationStack { BrowseContent(store: store) }
            .environment(\.horizontalSizeClass, .regular)
            .environment(\.mapStyleOverride, MapStyle(json: Self.listOfflineStyle)), size: CGSize(width: 768, height: 1024))
        defer { host.close() }
        try await listWait { host.descendants(of: UICollectionView.self).contains { $0.contentSize.height > $0.bounds.height * 2 } }
        let list = try #require(host.descendants(of: UICollectionView.self).first { $0.contentSize.height > $0.bounds.height * 2 })
        let total = (0..<list.numberOfSections).reduce(0) { $0 + list.numberOfItems(inSection: $1) }
        #expect(total == 2000, "Every filtered activity must have a reachable row")
        #expect(list.visibleCells.count < 100, "Lazy results must not instantiate thousands of rich rows")
        let lastSection = list.numberOfSections - 1
        list.scrollToItem(at: IndexPath(item: list.numberOfItems(inSection: lastSection) - 1, section: lastSection), at: .bottom, animated: false)
        try await Task.sleep(for: .milliseconds(200))
        let bottom = try #require(list.indexPathsForVisibleItems.max())
        #expect(bottom.item == list.numberOfItems(inSection: lastSection) - 1)
        store.inspect(2000)
        // Opening the adjacent detail changes the width and therefore the
        // estimated heights of 2,000 lazy rows. Capture the browsing position
        // after that layout settles, not during its asynchronous correction.
        try await listWait { list.bounds.width < 500 }
        let layoutDeadline = Date().addingTimeInterval(3)
        var previousSize = list.contentSize
        var previousOffset = list.contentOffset
        var stableSamples = 0
        while stableSamples < 5 && Date() < layoutDeadline {
            try await Task.sleep(for: .milliseconds(100))
            list.layoutIfNeeded()
            if list.contentSize == previousSize && list.contentOffset == previousOffset {
                stableSamples += 1
            } else { stableSamples = 0 }
            previousSize = list.contentSize
            previousOffset = list.contentOffset
        }
        try #require(stableSamples == 5, "The inspected list must settle before testing a tab round trip")
        let offset = list.contentOffset.y
        let settings = presentation.settings
        store.selectedTab = .map
        try await Task.sleep(for: .milliseconds(200))
        store.selectedTab = .list
        try await Task.sleep(for: .milliseconds(200))
        #expect(presentation.settings == settings)
        #expect(store.inspectedActivityID == 2000 && store.selectedActivityIDs.isEmpty)
        #expect(host.descendants(of: UICollectionView.self).contains { $0 === list })
        #expect(abs(list.contentOffset.y - offset) < 1, "Retained List restores its exact scroll position and adjacent detail")
        try host.save("list-tablet-retained-inspection")
    }

    @Test(arguments: ["phone", "large-text", "tablet", "tablet-landscape", "split-window", "tablet-large-text"])
    func listDetailUsesNavigationAndBackRetainsContext(scenario: String) async throws {
        let regular = scenario.hasPrefix("tablet") || scenario == "split-window"
        let largeText = scenario.contains("large-text")
        let size: CGSize = switch scenario {
        case "tablet-landscape": CGSize(width: 1180, height: 820)
        case "tablet", "tablet-large-text": CGSize(width: 820, height: 1180)
        case "split-window": CGSize(width: 650, height: 1000)
        default: CGSize(width: 390, height: 844)
        }
        let tablet = regular && size.width >= 760 && !largeText
        let presentation = ActivityListPresentation(defaults: nil)
        presentation.settings.sort = .init(field: .id, direction: .ascending)
        let store = ActivityStore(activities: (1...200).map { ActivityStoreSelectionTests.activity($0) }, listPresentation: presentation)
        store.selectedTab = .list
        store.replaceSelection(with: [3])
        store.activate(3)
        let host = try ListHarness(root: NavigationStack {
            ListScreen(store: store).navigationTitle("Activities").navigationBarTitleDisplayMode(.inline)
        }
        .environment(\.horizontalSizeClass, regular ? .regular : .compact)
        .environment(\.dynamicTypeSize, largeText ? .accessibility3 : .large),
        size: size)
        defer { host.close() }
        try await listWait { host.descendants(of: UICollectionView.self).first?.visibleCells.isEmpty == false }
        let list = try #require(host.descendants(of: UICollectionView.self).first)
        let browsingWidth = list.bounds.width
        #expect(browsingWidth >= size.width - 40, "Without inspection, browsing must use the window width")
        list.setContentOffset(CGPoint(x: 0, y: 617), animated: false)
        try await Task.sleep(for: .milliseconds(150))
        let offset = list.contentOffset
        let selection = store.selectedActivityIDs
        let settings = presentation.settings
        func cameraValues() -> [Double] {
            let value = store.mapContext.camera
            return [value.center.latitude, value.center.longitude, Double(value.zoom), value.bearing, Double(value.pitch)]
        }
        let camera = cameraValues()
        let request = store.mapContext.pendingRequest
        let navigation = try #require(host.controllers(of: UINavigationController.self).first)
        store.inspect(10)
        if tablet {
            try await Task.sleep(for: .milliseconds(250))
            #expect(navigation.viewControllers.count == 1, "Wide List shows adjacent detail without pushing")
            #expect(list.contentOffset == offset)
            #expect(list.bounds.width >= 400 && list.bounds.width <= browsingWidth - 340,
                    "Inspection must leave usable list and detail columns")
        } else {
            try await listWait { navigation.viewControllers.count == 2 && navigation.transitionCoordinator == nil }
            #expect(host.host.presentedViewController == nil, "Phone detail is a navigation destination, not a modal sheet")
            #expect(host.controllers(of: UIPageViewController.self).isEmpty, "List detail has no neighbouring-activity pager")
        }
        try host.save("list-detail-\(scenario)")
        #expect(store.selectedActivityIDs == selection && store.activeActivityID == 3)
        #expect(cameraValues() == camera && store.mapContext.pendingRequest == request)
        if tablet { store.dismissInspection() }
        else { navigation.popViewController(animated: false) }
        try await listWait { store.inspectedActivityID == nil && navigation.viewControllers.count == 1 }
        #expect(host.descendants(of: UICollectionView.self).contains { $0 === list }, "Back returns to the same retained native List")
        try await listWait { abs(list.bounds.width - browsingWidth) < 1 }
        #expect(abs(list.contentOffset.y - offset.y) < 1, "Back restores the exact scroll offset")
        #expect(presentation.settings == settings && store.selectedActivityIDs == selection && store.activeActivityID == 3)
        #expect(cameraValues() == camera && store.mapContext.pendingRequest == request)
        try host.save("list-back-\(scenario)")
        // Filter invalidation also closes the destination, with selection intact.
        store.inspect(10)
        if !tablet { try await listWait { navigation.viewControllers.count == 2 && navigation.transitionCoordinator == nil } }
        store.searchText = "No matching activity"
        try await listWait { store.inspectedActivityID == nil && navigation.viewControllers.count == 1 }
        #expect(store.selectedActivityIDs == selection)
    }

    @Test(arguments: [false, true])
    func listMapActionDoesNotPresentSheetOverPushedDetail(globe: Bool) async throws {
        let store = ActivityStore(activities: [ActivityStoreSelectionTests.activity(1),
                                               ActivityStoreSelectionTests.activity(2)],
                                  listPresentation: ActivityListPresentation(defaults: nil))
        store.selectedTab = .list
        store.addToSelection([1])
        let picker = RoutePicker(), sheets = BrowseSheetPresentation()
        let host = try ListHarness(root: AppShell(store: store, mapPicker: picker, sheets: sheets)
            .environment(\.horizontalSizeClass, .compact)
            .environment(\.mapStyleOverride, MapStyle(json: globe
                ? Self.listOfflineStyle.replacingOccurrences(of: "\"sources\":{}", with: "\"projection\":{\"name\":\"globe\"},\"sources\":{}")
                : Self.listOfflineStyle)),
            size: CGSize(width: 390, height: 844))
        defer { host.close() }
        try await listWait { host.descendants(of: UICollectionView.self).first?.visibleCells.isEmpty == false
            && host.descendants(of: MLNMapView.self).first?.renderer.isStyleLoaded == true }
        let map = try #require(host.descendants(of: MLNMapView.self).first)
        let navigation = try #require(host.controllers(of: UINavigationController.self).last)
        store.inspect(2)
        try await listWait { navigation.viewControllers.count == 2 && navigation.transitionCoordinator == nil }
        let reference = try #require(host.controllers(of: DetailBackGesture.Controller.self).last?.navigationReference)
        #expect(reference.controller === navigation)
        #expect(!sheets.mapResultsPresented)

        try host.save("list-detail-map-trailing")
        let captureDirectory = ProcessInfo.processInfo.environment["ACTIVITYMAP_LIST_MAP_HANDOFF_OUTPUT"]
            .map { URL(fileURLWithPath: $0) }
        if let directory = captureDirectory {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try Data().write(to: directory.appendingPathComponent("ready"))
            let deadline = Date().addingTimeInterval(60)
            while !FileManager.default.fileExists(atPath: directory.appendingPathComponent("recording").path), Date() < deadline {
                try await Task.sleep(for: .milliseconds(100))
            }
            try #require(FileManager.default.fileExists(atPath: directory.appendingPathComponent("recording").path))
            try await Task.sleep(for: .seconds(1))
        }
        let detailController = try #require(navigation.topViewController)
        let startZoom = map.renderer.cameraState.zoom
        var zoomSamples = [startZoom]
        showActivityOnMapFromDetail(2, store: store, navigationController: reference.controller)
        for _ in 0..<45 {
            try await Task.sleep(for: .milliseconds(16))
            zoomSamples.append(map.renderer.cameraState.zoom)
            if sheets.mapResultsPresented || host.host.presentedViewController != nil {
                #expect(navigation.viewControllers.count == 1,
                        "The Map sheet must never appear over a still-pushed List detail")
                #expect(navigation.transitionCoordinator?.viewController(forKey: .from) !== detailController,
                        "The outgoing detail must finish its transition before Map's sheet appears")
            }
        }
        try await listWait { sheets.mapResultsPresented && picker.detailID == 2 }
        try await listWait {

            return map.renderer.cameraState.zoom > startZoom + 1
        }
        let end = map.renderer.cameraState
        let delta = end.zoom - startZoom
        #expect(zoomSamples.filter { $0 > startZoom + delta * 0.1 && $0 < end.zoom - delta * 0.1 }.count >= 3,
                "Show on map must move through intermediate cameras while opening results, instead of jumping")
        #expect(zip(zoomSamples, zoomSamples.dropFirst()).allSatisfy { abs($1 - $0) < delta * 0.6 },
                "No single frame may jump most of the way to the fitted zoom")
        #expect(host.descendants(of: MLNMapView.self).first === map, "Navigation must retain the loaded map")
        let route = try #require(store.activities.first { $0.id == 2 }).coordinates
        let visible = map.bounds.inset(by: end.padding).insetBy(dx: -2, dy: -2)
        #expect(map.renderer.points(for: route).allSatisfy { visible.contains($0) },
                "The animation must finish with the route framed above the opening results sheet")
        #expect(store.selectedTab == .map && store.inspectedActivityID == nil)
        #expect(store.activeActivityID == 2 && store.selectedActivityIDs == [2])
        #expect(host.host.presentedViewController?.sheetPresentationController != nil)
        try host.save("list-detail-map-handoff")
        if let directory = captureDirectory { try Data().write(to: directory.appendingPathComponent("done")) }

        // An already-idle map must also render and consume explicit commands
        // without a tab switch, source change or new selection to wake it up.
        store.mapContext.request(.resetView)
        try await listWait {

            return store.mapContext.pendingRequest == nil
                && abs(map.renderer.cameraState.zoom - MapCamera.initial.zoom) < 0.01
        }
        store.mapContext.request(.fitSelection)
        try await listWait {

            return store.mapContext.pendingRequest == nil
                && map.renderer.cameraState.zoom > MapCamera.initial.zoom + 1
        }
        let fittedArea = map.bounds.inset(by: map.renderer.cameraState.padding).insetBy(dx: -2, dy: -2)
        let selectedRoute = store.activities.filter { store.selectedActivityIDs.contains($0.id) }.flatMap(\.coordinates)
        #expect(map.renderer.points(for: selectedRoute).allSatisfy { fittedArea.contains($0) })
        #expect(host.descendants(of: MLNMapView.self).first === map)
    }

    @Test(arguments: ["phone", "landscape", "large-text", "split-window"])
    func pushedListDetailReplacesTheShellHeader(scenario: String) async throws {
        let store = ActivityStore(activities: (1...100).map { ActivityStoreSelectionTests.activity($0) },
                                  listPresentation: ActivityListPresentation(defaults: nil))
        store.selectedTab = .list
        let size = scenario == "landscape" ? CGSize(width: 844, height: 390)
            : scenario == "split-window" ? CGSize(width: 650, height: 1000) : CGSize(width: 390, height: 844)
        let host = try ListHarness(root: AppShell(store: store)
            .environment(\.horizontalSizeClass, scenario == "split-window" ? .regular : .compact)
            .environment(\.verticalSizeClass, scenario == "landscape" ? .compact : .regular)
            .environment(\.dynamicTypeSize, scenario == "large-text" ? .accessibility3 : .large)
            .environment(\.mapStyleOverride, MapStyle(json: Self.listOfflineStyle)),
            size: size)
        defer { host.close() }
        try await listWait { host.descendants(of: UICollectionView.self).first?.visibleCells.isEmpty == false }
        let navigation = try #require(host.controllers(of: UINavigationController.self).last)
        let list = try #require(host.descendants(of: UICollectionView.self).first)
        list.setContentOffset(CGPoint(x: 0, y: 200), animated: false)
        try await Task.sleep(for: .milliseconds(200))
        let offset = list.contentOffset
        // The app draws its own browsing and detail bars at every size.
        let customRootHeader = true
        let headerHeight = scenario == "landscape" ? AppToolbarLayout.compactHeight : AppToolbarLayout.regularHeight
        #expect(navigation.isNavigationBarHidden, "The browsing header is the app's own bar")
        let headerBottom = try compactBrowseHeaderBottom(in: host.snapshot())
        #expect(abs(headerBottom - (host.window.safeAreaInsets.top + headerHeight)) < 1,
                "The browsing header ends \(headerHeight)pt below the top safe area")
        let listTop = list.convert(list.bounds, to: host.host.view).minY
        #expect(listTop + list.adjustedContentInset.top >= headerBottom,
                "The retained List starts below the visible shell bar")
        store.inspect(90)
        var openingFrames: [CGRect] = []
        var openingInsets: [CGFloat] = []
        // Include the animation itself: the regression occurred at its end,
        // before the old post-transition checks started observing the view.
        for _ in 0..<40 {
            try await Task.sleep(for: .milliseconds(40))
            if navigation.viewControllers.count == 2, let destination = navigation.topViewController {
                openingFrames.append(destination.view.frame)
                openingInsets.append(destination.view.safeAreaInsets.top)
                #expect(navigation.isNavigationBarHidden == customRootHeader)
            }
        }
        #expect(!openingFrames.isEmpty)
        #expect(openingFrames.allSatisfy { $0 == openingFrames.first })
        #expect(openingInsets.allSatisfy { abs($0 - (openingInsets.first ?? $0)) < 1 }, "Root and detail keep the same native bar inset during the push")
        try await listWait { navigation.viewControllers.count == 2 && navigation.transitionCoordinator == nil }
        let barFrame = navigation.navigationBar.convert(navigation.navigationBar.bounds, to: host.host.view)
        if customRootHeader {
            #expect(abs(try compactBrowseHeaderBottom(in: host.snapshot()) - headerBottom) < 1,
                    "The detail uses the same header height as its browsing root")
        } else {
            #expect(abs(barFrame.minY - host.host.view.safeAreaInsets.top) < 2,
                    "The detail's native Back/title bar occupies the top header position")
        }
        #expect(host.controllers(of: UINavigationController.self).filter {
            !$0.isNavigationBarHidden && $0.navigationBar.window != nil
        }.count == (customRootHeader ? 0 : 1), "Exactly one app or native navigation bar is visible")
        let contentFrame = navigation.topViewController?.view.frame
        try host.save("list-single-header-\(scenario)")
        for _ in 0..<5 {
            try await Task.sleep(for: .milliseconds(200))
            #expect(navigation.navigationBar.convert(navigation.navigationBar.bounds, to: host.host.view) == barFrame,
                    "The Back bar must not move after the push transition completes")
            #expect(navigation.topViewController?.view.frame == contentFrame,
                    "Detail content must not shift after the push transition completes")
        }
        #expect(navigation.isNavigationBarHidden == customRootHeader)
        let popGesture = try #require(navigation.interactivePopGestureRecognizer)
        #expect(popGesture.isEnabled)
        #expect(popGesture.delegate?.gestureRecognizerShouldBegin?(popGesture) == true,
                "The native edge-swipe recognizer must accept a pop with the bar hidden")
        let detailGestureDelegate = popGesture.delegate
        store.selectedTab = .map
        try await Task.sleep(for: .milliseconds(200))
        try host.save("list-detail-map-return-\(scenario)")
        #expect(host.accessibilityElement(label: "Settings") != nil,
                "The browsing header returns on Map while List retains its detail")
        store.selectedTab = .list
        try await listWait { navigation.viewControllers.count == 2 && navigation.transitionCoordinator == nil }
        #expect(store.inspectedActivityID == 90)
        navigation.popViewController(animated: true)
        try await listWait { store.inspectedActivityID == nil && navigation.transitionCoordinator == nil }
        #expect(list.contentOffset == offset)
        #expect(store.selectedActivityIDs.isEmpty)
        #expect(popGesture.delegate !== detailGestureDelegate, "Restore UIKit's gesture delegate after leaving detail")
        #expect(navigation.isNavigationBarHidden == customRootHeader && navigation.viewControllers.count == 1,
                "Back restores the root's compact or native browsing header")
        if customRootHeader {
            let restoredBottom = try compactBrowseHeaderBottom(in: host.snapshot())
            #expect(abs(restoredBottom - headerBottom) < 1,
                    "Back restores the compact browsing header inside the List root")
        }
        try host.save("list-single-header-back-\(scenario)")
    }

    @Test func largeListNavigationReusesBrowsingSnapshots() async throws {
        let presentation = ActivityListPresentation(defaults: nil)
        // Restored totals occupy one scrollable row and retain the warm browsing snapshots.
        presentation.settings.summaryMode = .filtered
        let store = ActivityStore(activities: (1...4575).map { ActivityStoreSelectionTests.activity($0) },
                                  listPresentation: presentation)
        store.selectedTab = .list
        let host = try ListHarness(root: NavigationStack {
            ListScreen(store: store).navigationTitle("Activities").navigationBarTitleDisplayMode(.inline)
        }.environment(\.horizontalSizeClass, .compact), size: CGSize(width: 390, height: 844))
        defer { host.close() }
        try await listWait { host.descendants(of: UICollectionView.self).first?.visibleCells.isEmpty == false }
        let list = try #require(host.descendants(of: UICollectionView.self).first)
        #expect((0..<list.numberOfSections).reduce(0) { $0 + list.numberOfItems(inSection: $1) } == 4576,
                "The List includes one summary row when its saved preference is enabled")
        list.setContentOffset(CGPoint(x: 0, y: 617), animated: false)
        try await Task.sleep(for: .milliseconds(100))
        let offset = list.contentOffset
        let filters = store.filterBuildCount, sorts = store.sortBuildCount
        let navigation = try #require(host.controllers(of: UINavigationController.self).first)
        for id in [4567, 4566, 4565] {
            store.inspect(id)
            try await listWait { navigation.viewControllers.count == 2 && navigation.transitionCoordinator == nil }
            #expect(navigation.interactivePopGestureRecognizer?.isEnabled == true)
            navigation.popViewController(animated: true)
            try await listWait { store.inspectedActivityID == nil && navigation.transitionCoordinator == nil }
            #expect(host.descendants(of: UICollectionView.self).contains { $0 === list })
            #expect(list.contentOffset == offset)
            #expect(store.filterBuildCount == filters && store.sortBuildCount == sorts,
                    "Native push/pop uses warm browsing snapshots instead of sorting all 4,575 activities")
        }
        try host.save("list-with-summary")
    }

    @Test func listPushedDetailSurvivesWindowResizing() async throws {
        let store = ActivityStore(activities: (1...20).map { ActivityStoreSelectionTests.activity($0) })
        store.selectedTab = .list
        let layout = ListLayoutFixture()
        let host = try ListHarness(root: AdaptiveListFixture(store: store, layout: layout), size: CGSize(width: 390, height: 844))
        defer { host.close() }
        try await listWait { host.descendants(of: UICollectionView.self).first?.visibleCells.isEmpty == false }
        let navigation = try #require(host.controllers(of: UINavigationController.self).first)
        store.inspect(10)
        try await listWait { navigation.viewControllers.count == 2 && navigation.transitionCoordinator == nil }
        host.window.frame.size = CGSize(width: 820, height: 1180)
        host.host.view.frame = host.window.bounds
        layout.sizeClass = .regular
        try await Task.sleep(for: .milliseconds(300))
        #expect(navigation.viewControllers.count == 2 && store.inspectedActivityID == 10,
                "Resizing keeps the open detail and its navigation context")
        host.window.frame.size = CGSize(width: 390, height: 844)
        host.host.view.frame = host.window.bounds
        layout.sizeClass = .compact
        try await listWait { navigation.viewControllers.count == 2 && navigation.transitionCoordinator == nil }
        #expect(store.inspectedActivityID == 10, "Returning to compact layout retains the open detail")
        navigation.popViewController(animated: false)
        try await listWait { store.inspectedActivityID == nil }
    }

    @Test(arguments: ["phone", "tablet"])
    func defaultListDensityFitsAtLeastNineRows(scenario: String) async throws {
        let tablet = scenario == "tablet"
        let activities = try (1...20).map { id in
            try StoredModelMapper.activity(Fixtures.activity([
                "id": String(id), "sport_type": "Ride", "name": "Morning ride along the river",
                "distance": 14800, "elapsed_time": 3600, "total_elevation_gain": 180,
            ]))
        }
        let store = ActivityStore(activities: activities, listPresentation: ActivityListPresentation(defaults: nil))
        store.selectedTab = .list
        store.replaceSelection(with: [19])
        let root = NavigationStack {
            ListScreen(store: store).navigationTitle("Activities").navigationBarTitleDisplayMode(.inline)
        }.environment(\.horizontalSizeClass, tablet ? .regular : .compact)
        let host = try ListHarness(root: root, size: tablet ? CGSize(width: 820, height: 1180) : CGSize(width: 375, height: 812))
        defer { host.close() }
        try await listWait { host.descendants(of: UICollectionView.self).first?.visibleCells.isEmpty == false }
        let list = try #require(host.descendants(of: UICollectionView.self).first)
        #expect(list.visibleCells.count >= 9, "Default rows should preserve browsing density even with longer activity names")
        #expect(list.visibleCells.allSatisfy { $0.bounds.height <= 76 }, "Default rows keep the name, local date, sport badge and three metrics within 76pt; measured heights: \(list.visibleCells.map { $0.bounds.height })")
        #expect(store.selectedActivityIDs == [19])
        try host.save("list-dense-\(scenario)")
    }

    @Test(arguments: ["small-phone", "large-text", "tablet", "details"])
    func listControlsAdaptToDeviceAndDensity(scenario: String) async throws {
        let presentation = ActivityListPresentation(defaults: nil)
        let largeText = scenario == "large-text"
        let tablet = scenario == "tablet"
        let details = scenario == "details"
        if details {
            presentation.settings.visibleMetrics = Set(ActivityListMetric.allCases)
            presentation.settings.width = .details
            presentation.settings.density = .compact
        }
        let activity = try StoredModelMapper.activity(Fixtures.activity([
            "name": "A long ride through the hills with friends and home along the river",
            "sport_type": "Ride", "distance": NSNull(), "elapsed_time": 0, "total_elevation_gain": 1200,
            "private": false, "description": "A long description remains accessible in Details.",
        ]))
        let store = ActivityStore(activities: [activity], listPresentation: presentation)
        store.selectedTab = .list
        store.setCombine(true)
        store.selectAllFiltered()
        let size = tablet ? CGSize(width: 768, height: 1024) : CGSize(width: 320, height: 700)
        let root = NavigationStack { ListScreen(store: store).navigationTitle("Activities") }
            .environment(\.horizontalSizeClass, tablet ? .regular : .compact)
            .environment(\.dynamicTypeSize, largeText ? .accessibility3 : .large)
        let host = try ListHarness(root: root, size: size)
        defer { host.close() }
        try await Task.sleep(for: .milliseconds(250))
        #expect(host.descendants(of: UICollectionView.self).first?.visibleCells.isEmpty == false)
        if details {
            #expect(host.descendants(of: UIScrollView.self).allSatisfy { $0 is UICollectionView },
                    "Details metrics must wrap inside the List, without a nested gesture-owning scroll view")
        }
        try host.save("list-\(scenario)")
    }

    @Test(arguments: [375.0, 402.0])
    func detailsMetricsAndSummaryTotalsAlign(width: Double) async throws {
        let presentation = ActivityListPresentation(defaults: nil)
        presentation.settings.visibleMetrics = [.distance, .elapsedTime, .elevationGain, .photos]
        presentation.settings.width = .details
        presentation.settings.summaryMode = .filtered
        // Short and long values, then one row that carries the large totals.
        let rows: [(Double, Int, Double)] = [(33_500, 15_120, 451), (3_800, 1_260, 35), (1_600, 1_200, 80),
                                             (15_700, 18_480, 1_355), (234_100, 40_000, 2_730)]
        var activities = rows.enumerated().map { index, row in
            var activity = ActivityStoreSelectionTests.activity(index + 1)
            activity.name = "Morning Ski"
            (activity.distance, activity.elapsedTime, activity.totalElevationGain) = row
            return activity
        }
        var large = ActivityStoreSelectionTests.activity(6)
        large.name = "Morning Ski"
        large.distance = 105_100_000; large.elapsedTime = 30_640_000; large.totalElevationGain = 2_292_401
        large.startDate = Date(timeIntervalSince1970: 0); large.startDateLocal = large.startDate
        activities.append(large)
        let store = ActivityStore(activities: activities, listPresentation: presentation)
        store.selectedTab = .list
        let host = try ListHarness(root: NavigationStack { ListScreen(store: store) }
            .environment(\.locale, Locale(identifier: "en_CH"))
            .environment(\.horizontalSizeClass, .compact), size: CGSize(width: width, height: 874))
        defer { host.close() }
        try await listWait { host.descendants(of: UICollectionView.self).first?.visibleCells.isEmpty == false }
        try await Task.sleep(for: .milliseconds(250))
        try host.save("list-details-aligned-\(Int(width))")

        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        let image = host.snapshot()
        try VNImageRequestHandler(cgImage: try #require(image.cgImage)).perform([request])
        let texts = (request.results ?? []).compactMap { result in
            result.topCandidates(1).first.map { (text: $0.string, box: result.boundingBox) }
        }
        for label in ["Elapsed time", "Elevation gain", "Photos"] {
            // The newest-ID row comes first; its oversized values may shift.
            // OCR edges wobble by up to 4pt; unaligned rows differ by 9pt or more.
            let edges = texts.filter { $0.text == label }.sorted { $0.box.midY > $1.box.midY }.dropFirst().map { $0.box.minX * width }
            #expect(edges.count == 5, "\(label) must be readable in each row: \(texts.map(\.text))")
            #expect((edges.max() ?? 0) - (edges.min() ?? 0) < 6, "\(label) must start at one position in every row: \(edges)")
        }
        let totals = texts.filter { (1 - $0.box.midY) * 874 < 200 && ($0.text.hasPrefix("105") || $0.text.hasPrefix("355d") || $0.text.hasPrefix("2’29") || $0.text.hasPrefix("2'29")) }
            .map { (1 - $0.box.midY) * 874 }
        #expect(totals.count == 3, "All three totals must be readable: \(texts.map(\.text))")
        #expect((totals.max() ?? 0) - (totals.min() ?? 0) < 2, "Summary totals must share one line: \(totals)")
    }

    private static let listOfflineStyle = ##"{"version":8,"sources":{},"layers":[{"id":"background","type":"background","paint":{"background-color":"#e5e8df"}}]}"##
}

@MainActor
private func listWait(sourceLocation: SourceLocation = #_sourceLocation, _ condition: () -> Bool) async throws {
    let deadline = Date().addingTimeInterval(8)
    while !condition(), Date() < deadline { try await Task.sleep(for: .milliseconds(50)) }
    try #require(condition(), sourceLocation: sourceLocation)
}

@MainActor
private final class ListHarness<Content: View> {
    let window: UIWindow
    let oldWindow: UIWindow?
    let host: UIHostingController<Content>
    init(root: Content, size: CGSize) throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        oldWindow = scene.keyWindow
        window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: size)
        host = UIHostingController(rootView: root)
        window.rootViewController = host
        window.makeKeyAndVisible()
        host.view.frame = window.bounds
        host.view.layoutIfNeeded()
    }
    func snapshot() -> UIImage {
        host.view.layoutIfNeeded()
        return UIGraphicsImageRenderer(bounds: host.view.bounds).image { _ in
            host.view.drawHierarchy(in: host.view.bounds, afterScreenUpdates: true)
        }
    }
    func save(_ name: String) throws {
        let image = snapshot()
        let directory = URL(fileURLWithPath: "/private/tmp/activitymap-ios-211-screenshots")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try image.pngData()?.write(to: directory.appendingPathComponent("\(name).png"))
    }
    func descendants<T: UIView>(of type: T.Type) -> [T] {
        func visit(_ view: UIView) -> [T] { ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap(visit) }
        return visit(host.view)
    }
    func controllers<T: UIViewController>(of type: T.Type) -> [T] {
        func visit(_ controller: UIViewController) -> [T] {
            ((controller as? T).map { [$0] } ?? []) + controller.children.flatMap(visit)
        }
        return visit(host)
    }
    func close() {
        window.isHidden = true
        window.rootViewController = nil
        oldWindow?.makeKeyAndVisible()
    }
    func accessibilityElement(label: String = "", value: String? = nil, identifier: String? = nil,
                              includingSheets: Bool = false, root: UIView? = nil) -> NSObject? {
        var visited: Set<ObjectIdentifier> = []
        func visit(_ object: NSObject) -> NSObject? {
            guard visited.insert(ObjectIdentifier(object)).inserted else { return nil }
            if let view = object as? UIView, view.isHidden || view.alpha == 0 { return nil }
            if (identifier.map { (object as? UIAccessibilityIdentification)?.accessibilityIdentifier == $0 }
                ?? (object.accessibilityLabel == label)),
               value.map({ object.accessibilityValue == $0 }) ?? true,
               !object.accessibilityFrame.isEmpty { return object }
            let count = object.accessibilityElementCount()
            if count > 0, count < 1000 {
                for index in 0..<count {
                    if let child = object.accessibilityElement(at: index) as? NSObject,
                       let found = visit(child) { return found }
                }
            }
            if let view = object as? UIView {
                for child in view.subviews { if let found = visit(child) { return found } }
            }
            return nil
        }
        return visit(root ?? (includingSheets ? window : host.view))
    }
    func accessibilityValues() -> [String] {
        var visited: Set<ObjectIdentifier> = []
        func visit(_ object: NSObject) -> [String] {
            guard visited.insert(ObjectIdentifier(object)).inserted else { return [] }
            var values = object.accessibilityValue.map { [$0] } ?? []
            if let view = object as? UIView { values += view.subviews.flatMap(visit) }
            let count = object.accessibilityElementCount()
            if count > 0, count < 1000 {
                for index in 0..<count {
                    if let child = object.accessibilityElement(at: index) as? NSObject { values += visit(child) }
                }
            }
            return values
        }
        return visit(host.view)
    }
}

@MainActor @Observable
private final class ListLayoutFixture {
    var sizeClass = UserInterfaceSizeClass.compact
}

private struct AdaptiveListFixture: View {
    let store: ActivityStore
    @Bindable var layout: ListLayoutFixture
    var body: some View {
        NavigationStack {
            ListScreen(store: store).navigationTitle("Activities").navigationBarTitleDisplayMode(.inline)
        }.environment(\.horizontalSizeClass, layout.sizeClass)
    }
}


// Selection-control visibility and return state are covered by ListSelectionUITests
// through XCUI; the hosted SwiftUI accessibility tree is not reliable on iOS 27.



extension RenderedRoutePickingTests {
    @Test(arguments: ["phone", "landscape", "large-text"])
    func mapSelectionControlsDisappearUntilAnotherPick(variant: String) async throws {
        let store = ActivityStore(activities: (1...3).map { ActivityStoreSelectionTests.activity($0) })
        store.replaceSelection(with: [1, 2])
        let picker = RoutePicker()
        let landscape = variant == "landscape"
        let host = try ListHarness(root: AppShell(store: store, mapPicker: picker)
            .environment(\.horizontalSizeClass, .compact)
            .environment(\.verticalSizeClass, landscape ? .compact : .regular)
            .environment(\.dynamicTypeSize, variant == "large-text" ? .accessibility3 : .large)
            .environment(\.mapStyleOverride, MapStyle(json: Self.listOfflineStyle)),
            size: landscape ? CGSize(width: 844, height: 390) : CGSize(width: 390, height: 844))
        defer { host.close() }
        try await listWait { host.accessibilityElement(label: "Combine selections", includingSheets: true) != nil }
        store.setCombine(true)
        try await listWait { host.accessibilityElement(label: "Deselect Activity 2", includingSheets: true) != nil }
        try host.save("selection-384-\(variant)-map")
        picker.showDetail(2, store: store)
        try await listWait { host.accessibilityElement(label: "Combine selections", includingSheets: true)?.accessibilityValue == "On" }
        store.setOnlySelected(true)
        #expect(store.visibleActivityIDs == [1, 2])
        store.clearSelection()
        try await listWait { !picker.isPresented && host.host.presentedViewController == nil }
        #expect(host.accessibilityElement(label: "Combine selections", includingSheets: true) == nil)
        #expect(!store.onlySelected && store.isCombining)
        try host.save("selection-384-\(variant)-map-empty")
        store.pickActivities([3])
        try await listWait { host.accessibilityElement(label: "Combine selections", includingSheets: true) != nil }
        #expect(store.selectedActivityIDs == [3])
    }
}


extension RenderedRoutePickingTests {
    @Test func nativeMiddleDetentStaysStillWhenSwitchingResultsAndDetail() async throws {
        let store = ActivityStore(activities: try GalleryLibrary.load().activities)
        store.replaceSelection(with: Array(store.activities.prefix(3).map(\.id)))
        store.setCombine(true)
        let picker = RoutePicker()
        let host = try ListHarness(root: MapResultsContainer(picker: picker, store: store,
            size: CGSize(width: 390, height: 844), topInset: 0, bottomInset: 34, largeText: false),
            size: CGSize(width: 390, height: 844))
        defer { host.host.dismiss(animated: false); host.close() }
        picker.reviewSelection(store: store)
        try await listWait { host.host.presentedViewController?.sheetPresentationController != nil }
        let controller = try #require(host.host.presentedViewController)
        let sheet = try #require(controller.sheetPresentationController)
        try await listWait { controller.transitionCoordinator == nil }
        #expect(!sheet.prefersScrollingExpandsWhenScrolledToEdge,
                "Results swipes must scroll rather than grow the sheet")
        let identifier = try #require(sheet.selectedDetentIdentifier)
        func height() -> CGFloat {
            controller.presentationController?.presentedView?.layer.presentation()?.bounds.height ?? controller.view.bounds.height
        }
        var detailHeight: CGFloat = 0
        for inspecting in [true, false, true, false] {
            let before = height()
            if inspecting { picker.showDetail(try #require(picker.candidateIDs.first), store: store) }
            else { picker.showResults() }
            #expect(!sheet.prefersScrollingExpandsWhenScrolledToEdge,
                    "Results and detail must share scroll-first gesture arbitration")
            var samples: [CGFloat] = []
            for _ in 0..<45 {
                try await Task.sleep(for: .milliseconds(16))
                samples.append(height())
                #expect(sheet.selectedDetentIdentifier == identifier, "Middle detent identity must remain stable in every frame")
                #expect(picker.detent == .medium, "UIKit must not feed an unintended compact/large fallback into the model")
                #expect(host.host.presentedViewController === controller)
            }
            let after = height()
            if inspecting { detailHeight = after }
            #expect(samples.allSatisfy { abs($0 - before) < 2 } && abs(after - before) < 2,
                    "Results/detail navigation must not resize the sheet: \(samples)")
        }
        // Adding/removing candidates also keeps the middle stop still.
        let beforeSelectionChange = height()
        store.replaceSelection(with: Array(store.activities.prefix(1).map(\.id)))
        picker.reconcile(with: store)
        for _ in 0..<30 {
            try await Task.sleep(for: .milliseconds(16))
            #expect(abs(height() - beforeSelectionChange) < 2)
            #expect(sheet.selectedDetentIdentifier == identifier)
        }
        picker.detent = .expanded
        try await listWait { sheet.selectedDetentIdentifier == .large }
        picker.showDetail(try #require(picker.candidateIDs.first), store: store)
        try await Task.sleep(for: .milliseconds(200))
        #expect(sheet.selectedDetentIdentifier == .large && picker.detent == .expanded)
        picker.detent = .medium
        try await listWait { sheet.selectedDetentIdentifier == identifier }
        try await Task.sleep(for: .milliseconds(800))
        #expect(abs(height() - detailHeight) < 2, "Returning from Large must use the current middle height")
        picker.detent = .compact
        try await listWait { sheet.selectedDetentIdentifier != identifier && sheet.selectedDetentIdentifier != .large }
        try await Task.sleep(for: .milliseconds(800))
        #expect(picker.detent == .compact && height() < 150)
        picker.detent = .medium
        try await listWait { sheet.selectedDetentIdentifier == identifier }
        try await Task.sleep(for: .milliseconds(800))
        #expect(abs(height() - detailHeight) < 2)
    }
}

extension RenderedRoutePickingTests {
    @Test func landscapeBrowsingReclaimsOnlyTheSideOppositeTheIsland() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        defer {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait))
        }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight))
        try await listWait { scene.effectiveGeometry.interfaceOrientation == .landscapeRight }
        let store = ActivityStore(activities: try GalleryLibrary.load().activities,
                                  listPresentation: ActivityListPresentation(defaults: nil))
        let picker = RoutePicker()
        store.setCombine(true)
        let host = try ListHarness(root: AppShell(store: store, mapPicker: picker)
            .environment(\.horizontalSizeClass, .compact)
            .environment(\.verticalSizeClass, .compact)
            .environment(\.mapStyleOverride, MapStyle(json: Self.listOfflineStyle)),
            size: scene.effectiveGeometry.coordinateSpace.bounds.size)
        defer { host.host.dismiss(animated: false); host.close() }
        for orientation in [UIInterfaceOrientation.landscapeRight, .landscapeLeft, .landscapeRight] {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: orientation == .landscapeRight ? .landscapeRight : .landscapeLeft))
            try await listWait { scene.effectiveGeometry.interfaceOrientation == orientation }
            host.window.frame = scene.effectiveGeometry.coordinateSpace.bounds
            host.host.view.frame = host.window.bounds
            host.host.view.layoutIfNeeded()
            let safe = host.window.safeAreaInsets
            let gain = PhoneLandscapeInsets.resolve(orientation: orientation, safeArea: safe, idiom: .phone)
            store.selectedTab = .list
            try await Task.sleep(for: .milliseconds(700))
            // Native List cells/backgrounds extend under both safe areas.
            // Measure the interactive detail row after its sport target/insets.
            let activity = try #require(store.listedActivities.first)
            let details = try #require(host.accessibilityElement(label: "Details for \(activity.name)"))
            let listFrame = host.window.convert(details.accessibilityFrame, from: nil)
            #expect(abs(listFrame.minX - (safe.left - gain.leading + 52)) < 2,
                    "List should keep the Island gutter and reclaim the opposite side: \(listFrame), \(safe)")
            #expect(abs(listFrame.maxX - (host.window.bounds.width - safe.right + gain.trailing - 8)) < 2)
            try host.save("polish-list-\(orientation.rawValue)")
            store.selectedTab = .map
            try await listWait { host.accessibilityElement(label: "Map layers") != nil }
            try await Task.sleep(for: .milliseconds(300))
            let layers = try #require(host.accessibilityElement(label: "Map layers"))
            let frame = host.window.convert(layers.accessibilityFrame, from: nil)
            #expect(abs(frame.maxX - (host.window.bounds.width - safe.right + gain.trailing - 20)) < 2,
                    "Controls follow the expanded content edge: \(frame), \(safe)")
            store.replaceSelection(with: Array(store.activities.prefix(3).map(\.id)))
            picker.reviewSelection(store: store)
            picker.detent = .compact
            try await listWait { host.accessibilityElement(label: "Fit selection") != nil }
            try host.save("polish-map-\(orientation.rawValue)")
            store.clearSelection()
        }
    }
}


extension RenderedRoutePickingTests {
    @Test func mapHeaderFitFollowsResultsAndDetail() async throws {
        let store = ActivityStore(activities: [ActivityStoreSelectionTests.activity(1),
            ActivityStoreSelectionTests.activity(2), ActivityStoreSelectionTests.activity(3, route: false)])
        store.replaceSelection(with: [1, 2, 3])
        let picker = RoutePicker()
        picker.reviewSelection(store: store)
        let host = try ListHarness(root: RoutePickerSheet(picker: picker, store: store, isSidePanel: true),
                                   size: CGSize(width: 390, height: 700))
        defer { host.close() }
        for id in [0, 1, 2, 0] {
            if id == 0 { picker.showResults() }
            else { picker.showDetail(id, store: store) }
            let activeID = store.activeActivityID
            let label = activeID == nil ? "Fit selection" : "Fit route"
            try await listWait { host.accessibilityElement(label: label) != nil }
            #expect(host.accessibilityElement(label: activeID == nil ? "Fit route" : "Fit selection") == nil)
            #expect(host.accessibilityElement(identifier: "activity-show-on-map") == nil,
                    "The Map detail heading must not offer a duplicate Fit button")
            let fit = try #require(host.accessibilityElement(label: label))
            #expect(fit.accessibilityActivate())
            try await listWait { store.mapContext.pendingRequest != nil }
            let request = try #require(store.mapContext.pendingRequest)
            #expect(request.action == (activeID.map { .fitActivity($0) } ?? .fitSelection))
            #expect(store.selectedActivityIDs == [1, 2, 3])
            #expect(picker.detailID == (id == 0 ? nil : id))
            store.mapContext.consume(request)
        }
        picker.showDetail(3, store: store)
        try await listWait { host.accessibilityElement(label: "Fit route")?.accessibilityTraits.contains(.notEnabled) == true }
        picker.detent = .compact
        try await Task.sleep(for: .milliseconds(150))
        #expect(host.accessibilityElement(label: "Fit route")?.accessibilityTraits.contains(.notEnabled) == true,
                "Collapsed detail retains its fit target, including no-GPS disabling")
        picker.showResults()
        #expect(host.accessibilityElement(label: "Fit route")?.accessibilityTraits.contains(.notEnabled) == true,
                "Returning to results keeps the active GPS-less route as the fit target")
        store.toggleActive(3)
        picker.reconcile(with: store)
        try await listWait { host.accessibilityElement(label: "Fit selection")?.accessibilityTraits.contains(.notEnabled) == false }
    }
}


extension RenderedRoutePickingTests {
    @Test(arguments: [false, true])
    func phoneTabsKeepHeaderGeometryAndStatusStyle(hasSelection: Bool) async throws {
        let store = ActivityStore(activities: (1...6).map { ActivityStoreSelectionTests.activity($0) })
        let picker = RoutePicker()
        if hasSelection { store.replaceSelection(with: Array(1...6)); picker.detent = .compact }
        let host = try ListHarness(root: AppShell(store: store, mapPicker: picker)
            .environment(\.horizontalSizeClass, .compact)
            .environment(\.mapStyleOverride, MapStyle(json: ##"{"version":8,"sources":{},"layers":[{"id":"background","type":"background","paint":{"background-color":"#81b77c"}}]}"##)),
            size: CGSize(width: 390, height: 844))
        defer { host.host.dismiss(animated: false); host.close() }
        var frames: [CGRect] = []
        var styles: [UIStatusBarStyle] = []
        let status = try #require(host.window.windowScene?.statusBarManager)
        for tab in [AppTab.stats, .list, .map, .stats, .map, .list] {
            store.selectedTab = tab
            try await Task.sleep(for: .milliseconds(600))
            let settings = try #require(host.accessibilityElement(label: "Settings"))
            frames.append(settings.accessibilityFrame)
            styles.append(status.statusBarStyle)
            try host.save("shell-header-\(tab)-\(hasSelection)")
        }
        #expect(frames.allSatisfy { abs($0.midY - frames[0].midY) < 1 }, "All tabs must keep the toolbar at the same height: \(frames)")
        #expect(styles.allSatisfy { $0 == styles[0] }, "Switching to Map must not change the clock/battery appearance: \(styles)")
        if hasSelection {
            store.selectedTab = .map
            picker.detent = .medium
            try await Task.sleep(for: .milliseconds(700))
            func saveSheet(_ name: String) throws {
                let image = UIGraphicsImageRenderer(bounds: host.window.bounds).image { _ in
                    host.window.drawHierarchy(in: host.window.bounds, afterScreenUpdates: true)
                }
                try image.pngData()?.write(to: URL(fileURLWithPath: "/tmp/activitymap-jump-review/\(name).png"))
            }
            try saveSheet("translucent-results")
            picker.showDetail(1, store: store)
            try await Task.sleep(for: .milliseconds(300))
            try saveSheet("translucent-detail")
        }
    }
}


extension RenderedRoutePickingTests {
    @Test func phoneLandscapeBrowseHeaderKeepsCompactGeometry() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        defer {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait))
        }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight))
        try await listWait { scene.effectiveGeometry.interfaceOrientation == .landscapeRight }
        let store = ActivityStore(activities: (1...3).map { ActivityStoreSelectionTests.activity($0) },
                                  listPresentation: ActivityListPresentation(defaults: nil))
        let host = try ListHarness(root: AppShell(store: store)
            .environment(\.horizontalSizeClass, .compact)
            .environment(\.verticalSizeClass, .compact)
            .environment(\.dynamicTypeSize, .large)
            .environment(\.mapStyleOverride, MapStyle(json: Self.listOfflineStyle)),
            size: scene.effectiveGeometry.coordinateSpace.bounds.size)
        defer { host.host.dismiss(animated: false); host.close() }
        for orientation in [UIInterfaceOrientation.landscapeRight, .landscapeLeft] {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: orientation == .landscapeRight ? .landscapeRight : .landscapeLeft))
            try await listWait { scene.effectiveGeometry.interfaceOrientation == orientation }
            host.window.frame = scene.effectiveGeometry.coordinateSpace.bounds
            host.host.view.frame = host.window.bounds
            host.host.view.layoutIfNeeded()
            for tab in [AppTab.map, .list, .stats] {
                store.selectedTab = tab
                try await Task.sleep(for: .milliseconds(500))
                let image = host.snapshot()
                let headerBottom = try compactBrowseHeaderBottom(in: image)
                let expectedBottom = host.window.safeAreaInsets.top + 44
                #expect(abs(headerBottom - expectedBottom) < 1,
                        "Landscape browsing keeps a 44pt blue header below the top safe area: \(tab), \(headerBottom), \(expectedBottom)")
                #expect(host.controllers(of: UINavigationController.self).allSatisfy {
                    $0.isNavigationBarHidden || $0.navigationBar.window == nil
                }, "The compact root header must not be stacked with another native navigation bar")
                let pixels = try #require(image.cgImage)
                let scale = CGFloat(pixels.width) / image.size.width
                let header = try #require(pixels.cropping(to: CGRect(x: 0, y: 0, width: pixels.width,
                    height: Int((expectedBottom * scale).rounded()))))
                let request = VNRecognizeTextRequest()
                request.recognitionLevel = .accurate
                request.recognitionLanguages = ["en-US"]
                request.usesLanguageCorrection = false
                try VNImageRequestHandler(cgImage: header).perform([request])
                let text = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ")
                #expect(["Map", "Activities", "Stats"].allSatisfy { text.contains($0) },
                        "All browsing destinations remain visibly labelled in the compact header: \(text)")
                try host.save("compact-header-\(tab.title.lowercased())-\(orientation.rawValue)")
            }
        }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait))
        try await listWait { scene.effectiveGeometry.interfaceOrientation == .portrait }
    }
}

extension RenderedRoutePickingTests {
    @Test func landscapeToolbarStaysCompactThroughListAndStatsNavigation() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        defer {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait))
        }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight))
        try await listWait { scene.effectiveGeometry.interfaceOrientation == .landscapeRight }
        let store = ActivityStore(activities: try GalleryLibrary.load().activities,
                                  listPresentation: ActivityListPresentation(defaults: nil))
        store.stats.refreshToday(now: StatsDates.date(StatsDates.day("2026-10-07")), timeZone: .gmt)
        store.selectedTab = .list
        let dashboard = StatsDashboardState()
        await StatsDashboardTests.load(dashboard, store)
        let stats = BrowseStatsDestination { store, _ in AnyView(StatsScreen(store: store, dashboard: dashboard)) }
        let host = try ListHarness(root: AppShell(store: store, statsContent: stats)
            .environment(\.statsDetailPresentation, .navigation)
            .environment(\.horizontalSizeClass, .compact)
            .environment(\.verticalSizeClass, .compact)
            .environment(\.dynamicTypeSize, .large)
            .environment(\.mapStyleOverride, MapStyle(json: Self.listOfflineStyle)),
            size: scene.effectiveGeometry.coordinateSpace.bounds.size)
        defer { host.host.dismiss(animated: false); host.close() }

        func checkHeader(_ capture: String) throws {
            let bottom = try compactBrowseHeaderBottom(in: host.snapshot())
            #expect(abs(bottom - host.window.safeAreaInsets.top - 44) < 1,
                    "Every landscape navigation level has one 44pt toolbar: \(capture), \(bottom)")
            #expect(host.controllers(of: UINavigationController.self).allSatisfy {
                $0.isNavigationBarHidden || $0.navigationBar.window == nil
            }, "The shared compact toolbar replaces every native bar in landscape")
            try host.save("shared-toolbar-\(capture)")
        }
        func push(_ navigation: UINavigationController, depth: Int, capture: String, action: () -> Void) async throws {
            action()
            var safeAreaTops: [CGFloat] = []
            var scrollInsets: [CGFloat] = []
            var viewportHeights: [CGFloat] = []
            for _ in 0..<30 {
                try await Task.sleep(for: .milliseconds(25))
                if navigation.viewControllers.count == depth, let destination = navigation.topViewController,
                   let scroll = host.descendants(of: UIScrollView.self).first(where: {
                       $0.isDescendant(of: destination.view) && $0.bounds.height > 100
                   }) {
                    safeAreaTops.append(destination.view.safeAreaInsets.top)
                    scrollInsets.append(scroll.adjustedContentInset.top)
                    viewportHeights.append(scroll.bounds.height)
                }
            }
            try await listWait { navigation.viewControllers.count == depth && navigation.transitionCoordinator == nil }
            for samples in [safeAreaTops, scrollInsets, viewportHeights] {
                let first = try #require(samples.first)
                #expect(samples.allSatisfy { abs($0 - first) < 1 },
                        "Destination layout remains stable during a native push: \(capture), \(samples)")
            }
            try checkHeader(capture)
            let gesture = try #require(navigation.interactivePopGestureRecognizer)
            #expect(gesture.isEnabled)
            #expect(gesture.delegate?.gestureRecognizerShouldBegin?(gesture) == true,
                    "Hiding native chrome must preserve native edge-swipe Back")
        }

        try await listWait { host.descendants(of: UICollectionView.self).contains { $0.contentSize.height > $0.bounds.height * 2 } }
        let list = try #require(host.descendants(of: UICollectionView.self).first { $0.contentSize.height > $0.bounds.height * 2 })
        let listNavigation = try #require(host.controllers(of: UINavigationController.self).last)
        list.setContentOffset(CGPoint(x: 0, y: 500), animated: false)
        try await Task.sleep(for: .milliseconds(200))
        let listOffset = list.contentOffset
        try checkHeader("list-root")
        let activityID = try #require(store.activities.first?.id)
        try await push(listNavigation, depth: 2, capture: "list-detail") { store.inspect(activityID) }
        listNavigation.popViewController(animated: true)
        try await listWait { listNavigation.viewControllers.count == 1 && listNavigation.transitionCoordinator == nil && store.inspectedActivityID == nil }
        #expect(list.contentOffset == listOffset, "Back preserves the exact List scroll position")
        try checkHeader("list-back")
        store.selectedTab = .map
        try await Task.sleep(for: .milliseconds(400))
        try checkHeader("map-root")
        store.selectedTab = .stats
        try await listWait { dashboard.completedTiles.count == StatsDashboard.tiles.count }
        try await Task.sleep(for: .milliseconds(300))
        let statsNavigation = try #require(host.controllers(of: UINavigationController.self).first)
        let statsRoot = try #require(statsNavigation.viewControllers.first?.view)
        let statsScroll = try #require(host.descendants(of: UIScrollView.self).first {
            !($0 is UICollectionView) && $0.isDescendant(of: statsRoot) && $0.contentSize.height > 1500
        })
        statsScroll.setContentOffset(CGPoint(x: 0, y: 500), animated: false)
        try await Task.sleep(for: .milliseconds(100))
        let statsOffset = statsScroll.contentOffset
        try checkHeader("stats-root")
        try await push(statsNavigation, depth: 2, capture: "stats-focus") { dashboard.toggleExpansion(.weeklyVolume) }
        try await push(statsNavigation, depth: 3, capture: "stats-activity") { dashboard.inspectedActivityID = activityID }
        statsNavigation.popViewController(animated: true)
        try await listWait { statsNavigation.viewControllers.count == 2 && statsNavigation.transitionCoordinator == nil && dashboard.inspectedActivityID == nil }
        #expect(dashboard.expandedTile == .weeklyVolume)
        try checkHeader("stats-activity-back")
        statsNavigation.popViewController(animated: true)
        try await listWait { statsNavigation.viewControllers.count == 1 && statsNavigation.transitionCoordinator == nil && dashboard.expandedTile == nil }
        #expect(statsScroll.contentOffset == statsOffset, "Closing focus preserves the Stats dashboard scroll position")
        #expect(store.selectedActivityIDs.isEmpty && store.mapContext.pendingRequest == nil)
        try checkHeader("stats-focus-back")
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait))
        try await listWait { scene.effectiveGeometry.interfaceOrientation == .portrait }
    }
}

/// Read the solid navigation-blue strip at the blank physical left margin.
/// Decode to explicit RGBA instead of assuming the renderer's provider format.
@MainActor
func compactBrowseHeaderBottom(in image: UIImage) throws -> CGFloat {
    let pixels = try #require(image.cgImage)
    let width = pixels.width, height = pixels.height
    var rgba = [UInt8](repeating: 0, count: width * height * 4)
    try rgba.withUnsafeMutableBytes { buffer in
        let context = try #require(CGContext(data: buffer.baseAddress, width: width, height: height,
            bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue))
        context.draw(pixels, in: CGRect(x: 0, y: 0, width: width, height: height))
    }
    let scale = CGFloat(width) / image.size.width
    let x = min(width - 1, max(0, Int((2 * scale).rounded())))
    func isNavigationBlue(_ row: Int) -> Bool {
        let offset = (row * width + x) * 4
        let red = Double(rgba[offset]) / 255, green = Double(rgba[offset + 1]) / 255
        let blue = Double(rgba[offset + 2]) / 255
        return red < 0.22 && green > 0.30 && green < 0.62 && blue > 0.65
            && blue - red > 0.35 && blue - green > 0.15
    }
    var bottom = 0
    while bottom < height && isNavigationBlue(bottom) { bottom += 1 }
    #expect(bottom > 0 && bottom < height, "The rendered header has a solid blue top edge and a visible lower boundary")
    return CGFloat(bottom) / scale
}

extension RenderedRoutePickingTests {
    /// The List detail states where it is in the order Previous and Next step
    /// through: the sorted List after filters, on the phone push and in the
    /// iPad inspector (#351).
    @Test(arguments: ["phone", "tablet"])
    func listDetailShowsItsPositionInTheSortedFilteredList(scenario: String) async throws {
        let tablet = scenario == "tablet"
        let activities = try (1...12).map { id in
            try StoredModelMapper.activity(Fixtures.activity([
                "id": String(id), "sport_type": id.isMultiple(of: 2) ? "Run" : "Ride",
                "name": id.isMultiple(of: 2) ? "Run \(id)" : "Ride \(id)",
            ]))
        }
        let presentation = ActivityListPresentation(defaults: nil)
        presentation.settings.sort = .init(field: .id, direction: .descending)
        let store = ActivityStore(activities: activities, listPresentation: presentation)
        store.selectedTab = .list
        let host = try ListHarness(root: NavigationStack {
            ListScreen(store: store).navigationTitle("Activities").navigationBarTitleDisplayMode(.inline)
        }.environment(\.horizontalSizeClass, tablet ? .regular : .compact),
            size: tablet ? CGSize(width: 820, height: 1180) : CGSize(width: 402, height: 874))
        defer { host.close() }
        try await listWait { host.descendants(of: UICollectionView.self).first?.visibleCells.isEmpty == false }
        // Read the pixels: the label has to be visible, not only present.
        // ActivityContinuationUITests checks the same element for VoiceOver.
        func position() -> String? {
            guard var image = host.snapshot().cgImage else { return nil }
            // The inspector's header: small text reads reliably when it fills the frame.
            if tablet, let header = image.cropping(to: CGRect(x: image.width / 2, y: 0, width: image.width / 2, height: image.height / 4)) {
                image = header
            }
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            try? VNImageRequestHandler(cgImage: image).perform([request])
            return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
                .compactMap { $0.firstMatch(of: /\b\d+ of \d+\b/).map { String($0.output) } }.first
        }
        #expect(position() == nil, "No position without an open detail")

        #expect(store.listedActivities.map(\.id) == Array((1...12).reversed()))
        store.inspect(9)
        try await listWait { position() == "4 of 12" }

        // Filtering recounts over the rows that remain, in their sorted order.
        store.searchText = "Ride"
        #expect(store.listedActivities.map(\.id) == [11, 9, 7, 5, 3, 1])
        try await listWait { position() == "2 of 6" }

        // The same sequence Next uses.
        let next = try #require(ActivityDetailSequence(ids: store.listedActivities.map(\.id), currentID: 9).nextID)
        store.inspect(next)
        try await listWait { position() == "3 of 6" }
        try host.save("list-position-\(scenario)")

        // Reversing the sort mirrors the position.
        presentation.settings.sort = .init(field: .id, direction: .ascending)
        try await listWait { position() == "4 of 6" }

        // One row has neither neighbours nor a position.
        store.searchText = "Ride 7"
        #expect(store.listedActivities.map(\.id) == [7])
        try await listWait { store.inspectedActivityID == 7 && position() == nil }
    }
}
