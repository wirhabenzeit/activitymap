import CoreGraphics
import MapLibre

extension RoutePicker {
    private static let unavailableMessage = "Routes could not be selected. Wait for the map to load and try again."

    func pick(at point: CGPoint, map: MapController, store: ActivityStore) {
        let request = invalidateQuery()
        guard store.routeGeometry.revision == store.activitiesRevision else { return }
        guard map.isStyleLoaded, map.view.style?.layer(withIdentifier: RouteSource.ordinaryLayerID) != nil else {
            errorMessage = Self.unavailableMessage
            return
        }
        let rect = CGRect(x: point.x - RouteHitTesting.radius, y: point.y - RouteHitTesting.radius,
                          width: RouteHitTesting.radius * 2, height: RouteHitTesting.radius * 2)
        let features = map.view.visibleFeatures(in: rect, styleLayerIdentifiers: [RouteSource.ordinaryLayerID])
        let ids = RouteHitTesting.orderedIDs(features: features, at: point,
            eligibleIDs: store.visibleActivityIDs, project: map.points(for:))
        apply(ids: ids, adding: store.isCombining, request: request, store: store)
    }
}
