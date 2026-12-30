import SwiftUI

/// One Strava connection flow for every entry point: Map, List, Stats, the
/// account menu and the Profile sheet (issue #304). `AppShell` provides it
/// from `AuthController`; views start the hosted authorization directly, with
/// no ActivityMap screen in between.
struct StravaConnect {
    var start: @MainActor () -> Void = {}
    var isConnecting = false
    /// The last attempt failed for a reason other than the person cancelling.
    var failed = false
    var restoreSession: @MainActor () async -> Void = {}
    var isVerifyingSession = false
    /// The server asked not to check the session again before this time.
    var restoreRetryAt: Date?
}

private struct StravaConnectKey: EnvironmentKey {
    static let defaultValue = StravaConnect()
}

extension EnvironmentValues {
    var stravaConnect: StravaConnect {
        get { self[StravaConnectKey.self] }
        set { self[StravaConnectKey.self] = newValue }
    }
}

/// Strava's official "Connect with Strava" artwork at its native 193 × 48
/// proportions, including Strava's own padding. Progress is shown beside the
/// artwork, never drawn over it.
struct StravaConnectButton: View {
    @Environment(\.stravaConnect) private var connect

    var body: some View {
        HStack(spacing: 12) {
            Button { connect.start() } label: {
                Image("StravaConnect")
                    .resizable()
                    .aspectRatio(193.0 / 48.0, contentMode: .fit)
                    .frame(width: 193, height: 48)
            }
            .buttonStyle(.plain)
            .disabled(connect.isConnecting)
            .opacity(connect.isConnecting ? 0.6 : 1)
            .accessibilityLabel(Text(AppMessages.connectButton()))
            .accessibilityHint(Text(AppMessages.connectHint()))
            .accessibilityIdentifier("strava-connect")
            if connect.isConnecting {
                ProgressView().accessibilityLabel(Text(AppMessages.connectWaiting()))
            }
        }
    }
}

/// The button with its adjacent failure and permission explanation.
struct StravaConnectControls: View {
    var alignment: HorizontalAlignment = .center
    /// The permission explanation matters before connecting, not afterwards.
    var showsPermissions = true
    @Environment(\.stravaConnect) private var connect

    var body: some View {
        VStack(alignment: alignment, spacing: 12) {
            StravaConnectButton()
            if connect.failed && !connect.isConnecting {
                Text(AppMessages.connectFailed())
                    .font(.subheadline)
                    .foregroundStyle(.red)
                    .accessibilityIdentifier("strava-connect-failure")
            }
            if showsPermissions {
                Text(AppMessages.connectPermissions())
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            PoweredByStrava()
        }
        .multilineTextAlignment(alignment == .center ? .center : .leading)
    }
}

/// The single connection prompt (#304): a centred card floating over the
/// whole shell, header included, on a frosted backdrop. Map, List and Stats
/// stay visible but out of reach behind it, so there is exactly one button.
struct StravaConnectOverlay: View {
    let prompt: StravaConnectPrompt
    @Environment(\.stravaConnect) private var connect

    var body: some View {
        ZStack {
            Rectangle().fill(.ultraThinMaterial).ignoresSafeArea()
            ViewThatFits(in: .vertical) {
                card
                ScrollView { card.padding(.vertical, 24) }
                    .scrollBounceBehavior(.basedOnSize)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityIdentifier("strava-connect-overlay")
    }

    private var card: some View {
        VStack(spacing: 20) {
            VStack(spacing: 8) {
                Text(prompt.localizedTitle)
                    .font(.title3.weight(.semibold))
                    .accessibilityAddTraits(.isHeader)
                Text(prompt.localizedMessage)
                    .foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            if prompt.recovery == .verifySession {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    Button {
                        Task { await connect.restoreSession() }
                    } label: {
                        HStack {
                            if connect.isVerifyingSession { ProgressView() }
                            Text(connect.isVerifyingSession ? AppMessages.connectVerifyPending() : AppMessages.connectVerifyRetry())
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(connect.isVerifyingSession || (connect.restoreRetryAt.map { $0 > context.date } ?? false))
                    .accessibilityIdentifier("strava-verify-session")
                }
            } else {
                StravaConnectControls()
            }
        }
        .padding(24)
        .frame(maxWidth: 420)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: .black.opacity(0.18), radius: 30, y: 12)
        .padding(.horizontal, 20)
    }
}
