import SwiftUI
import WidgetKit

// « Commute » : aller et retour du trajet fixé dans Moi (table commute_alerts). Aujourd'hui jusqu'au départ du retour,
// ensuite le jour ouvré suivant.
struct CommuteEntry: TimelineEntry {
    let date: Date
    let state: WidgetState<CommutePayload>

    static let sample = CommuteEntry(date: Date(), state: .ready(CommutePayload(at: 0, next: 0, commute: CommuteInfo(
        title: "Commute", day: tr("demain", "tomorrow"),
        go: CommuteLeg(label: tr("Aller 7:45", "Out 7:45"), past: false,
                       wx: Weather(lvl: 0, txt: "", short: tr("Au sec", "Dry"), temp: "11 °C", rain: "0 mm", wind: "8 km/h", windKind: "side", sky: "sun")),
        back: CommuteLeg(label: tr("Retour 17:30", "Home 17:30"), past: false,
                         wx: Weather(lvl: 1, txt: "", short: tr("Quelques gouttes", "A few drops"), temp: "16 °C", rain: "1 mm", wind: "12 km/h", windKind: "side", sky: "rain")),
        url: "cc.sillage.app://commute?open=taf")), stale: false))
}

struct CommuteProvider: TimelineProvider {
    func placeholder(in context: Context) -> CommuteEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (CommuteEntry) -> Void) {
        if context.isPreview { completion(.sample); return }
        Task { completion(CommuteEntry(date: Date(), state: await WidgetAPI.load(CommutePayload.self, kind: "commute"))) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<CommuteEntry>) -> Void) {
        Task {
            let state = await WidgetAPI.load(CommutePayload.self, kind: "commute")
            var next = Date().addingTimeInterval(1800)
            if case .ready(let payload, let stale) = state { next = nextDate(payload.next, stale: stale) }
            completion(Timeline(entries: [CommuteEntry(date: Date(), state: state)], policy: .after(next)))
        }
    }
}

struct CommuteWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "cc.sillage.app.commute", provider: CommuteProvider()) { entry in
            CommuteView(entry: entry)
        }
        .configurationDisplayName("Commute")
        .description(tr("La météo de ton aller et de ton retour.", "The weather for your ride to work and home."))
        .supportedFamilies([.systemSmall])
    }
}

struct CommuteView: View {
    @Environment(\.colorScheme) private var scheme
    let entry: CommuteEntry

    private var ink: Color { scheme == .dark ? Brand.heroInk : Brand.hero }
    private var muted: Color { scheme == .dark ? Brand.heroMuted : Brand.muted }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .foregroundStyle(ink)
            .containerBackground(for: .widget) { scheme == .dark ? Brand.panelDark : Color.white }
            .widgetURL(URL(string: "cc.sillage.app://commute?open=taf"))
    }

    @ViewBuilder private var content: some View {
        switch entry.state {
        case .signedOut:
            WidgetNote(title: "Commute", text: tr("Ouvre Sillage et connecte-toi.", "Open Sillage and sign in."))
        case .offline:
            WidgetNote(title: "Commute", text: tr("Météo indisponible pour l'instant.", "Weather unavailable right now."))
        case .ready(let payload, let stale):
            if let commute = payload.commute {
                VStack(alignment: .leading, spacing: 0) {
                    Text("Commute").font(Brand.title(15)).lineLimit(1)
                    Text(stale ? staleText(payload.at) : commute.day)
                        .font(.system(size: 13)).foregroundStyle(muted).lineLimit(1)
                    Spacer(minLength: 4)
                    leg(commute.go)
                    Spacer(minLength: 4)
                    leg(commute.back)
                }
            } else {
                WidgetNote(title: "Commute", text: tr("Fixe ton trajet dans Moi, Mon trajet Commute.", "Set your commute in the Me tab."))
            }
        }
    }

    private func leg(_ leg: CommuteLeg) -> some View {
        HStack(spacing: 8) {
            Image(systemName: leg.wx?.skySymbol ?? "questionmark")
                .font(.system(size: 18)).foregroundStyle(skyColor(leg.wx?.sky)).frame(width: 24)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Text(leg.label).font(.system(size: 12)).foregroundStyle(muted).lineLimit(1)
                Text(summary(leg.wx)).font(.system(size: 14, weight: .bold)).lineLimit(1).minimumScaleFactor(0.7)
            }
        }
        .opacity(leg.past ? 0.5 : 1) // l'aller déjà fait
    }

    private func summary(_ wx: Weather?) -> String {
        guard let wx = wx else { return tr("Pas de prévision", "No forecast") }
        return wx.sky == "rain" || wx.sky == "snow" ? "\(wx.temp), \(wx.rain)" : "\(wx.temp), " + tr("sec", "dry")
    }

    private func skyColor(_ sky: String?) -> Color {
        switch sky {
        case "sun", "moon": return scheme == .dark ? Brand.yellow : Brand.yellowDark
        case "rain", "snow": return scheme == .dark ? Brand.rain : Brand.rainDark
        default: return muted
        }
    }
}
