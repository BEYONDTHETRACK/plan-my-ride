import SwiftUI
import WidgetKit

// « Prochaine sortie » : la plus proche des sorties dont le jour et l'heure sont réglés dans l'app (table ride_plans).
struct RideEntry: TimelineEntry {
    let date: Date
    let state: WidgetState<RidePayload>

    static let sample = RideEntry(date: Date(), state: .ready(RidePayload(at: 0, next: 0, ride: RideInfo(
        name: tr("Tour du lac d'Annecy", "Lake Annecy loop"),
        when: tr("Samedi, départ 9:00", "Saturday, start 9:00"),
        whenShort: tr("Sam., 9:00", "Sat, 9:00"),
        url: "cc.sillage.app://ride",
        note: nil,
        wx: Weather(lvl: 0, txt: tr("Belles conditions : au sec", "Great conditions: dry"), short: tr("Au sec", "Dry"),
                    temp: tr("12 à 18 °C", "12 to 18 °C"), rain: "0 mm", wind: "9 km/h", windKind: "side", sky: "sun"))), stale: false))
}

struct RideProvider: TimelineProvider {
    func placeholder(in context: Context) -> RideEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (RideEntry) -> Void) {
        if context.isPreview { completion(.sample); return } // galerie des widgets
        Task { completion(RideEntry(date: Date(), state: await WidgetAPI.load(RidePayload.self, kind: "ride"))) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<RideEntry>) -> Void) {
        Task {
            let state = await WidgetAPI.load(RidePayload.self, kind: "ride")
            var next = Date().addingTimeInterval(1800)
            if case .ready(let payload, let stale) = state { next = nextDate(payload.next, stale: stale) }
            completion(Timeline(entries: [RideEntry(date: Date(), state: state)], policy: .after(next)))
        }
    }
}

struct RideWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "cc.sillage.app.ride", provider: RideProvider()) { entry in
            RideView(entry: entry)
        }
        .configurationDisplayName(tr("Prochaine sortie", "Next ride"))
        .description(tr("La météo sur la trace de ta prochaine sortie.", "The weather along your next ride."))
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct RideView: View {
    @Environment(\.widgetFamily) private var family
    let entry: RideEntry

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .foregroundStyle(Brand.heroInk)
            .containerBackground(for: .widget) { Brand.hero }
            .widgetURL(link)
    }

    private var link: URL? {
        if case .ready(let payload, _) = entry.state, let ride = payload.ride { return URL(string: ride.url) }
        return URL(string: "cc.sillage.app://ride")
    }

    @ViewBuilder private var content: some View {
        switch entry.state {
        case .signedOut:
            WidgetNote(title: tr("Prochaine sortie", "Next ride"), text: tr("Ouvre Sillage et connecte-toi.", "Open Sillage and sign in."))
        case .offline:
            WidgetNote(title: tr("Prochaine sortie", "Next ride"), text: tr("Météo indisponible pour l'instant.", "Weather unavailable right now."))
        case .ready(let payload, let stale):
            if let ride = payload.ride {
                if family == .systemMedium {
                    medium(ride, staleAt: stale ? payload.at : nil)
                } else {
                    small(ride, staleAt: stale ? payload.at : nil)
                }
            } else {
                WidgetNote(title: tr("Prochaine sortie", "Next ride"),
                           text: tr("Règle le jour et l'heure d'un parcours dans Sillage.", "Set a day and time for a route in Sillage."))
            }
        }
    }

    private func medium(_ ride: RideInfo, staleAt: Double?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(staleAt.map(staleText) ?? ride.when)
                .font(.system(size: 13)).foregroundStyle(Brand.heroMuted).lineLimit(1)
            Text(ride.name)
                .font(Brand.title(18)).lineLimit(1).minimumScaleFactor(0.7).padding(.top, 2)
            Spacer(minLength: 6)
            if let wx = ride.wx {
                Text(wx.txt)
                    .font(.system(size: 14, weight: .semibold)).foregroundStyle(Brand.yellow)
                    .lineLimit(2).minimumScaleFactor(0.8)
                Spacer(minLength: 6)
                HStack {
                    Fact(symbol: wx.skySymbol, color: Brand.yellow, text: wx.temp)
                    Spacer(minLength: 4)
                    Fact(symbol: "drop.fill", color: Brand.rain, text: wx.rain)
                    Spacer(minLength: 4)
                    Fact(symbol: "wind", color: windColor(wx), text: wx.wind)
                }
            } else {
                Text(ride.note ?? "").font(.system(size: 14)).lineLimit(2)
            }
        }
    }

    private func small(_ ride: RideInfo, staleAt: Double?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(staleAt.map(staleText) ?? ride.whenShort)
                .font(.system(size: 13)).foregroundStyle(Brand.heroMuted).lineLimit(1).minimumScaleFactor(0.8)
            Text(ride.name)
                .font(Brand.title(16)).lineLimit(2).minimumScaleFactor(0.8).padding(.top, 2)
            Spacer(minLength: 4)
            if let wx = ride.wx {
                Text(wx.short)
                    .font(.system(size: 14, weight: .bold)).foregroundStyle(Brand.yellow)
                    .lineLimit(2).minimumScaleFactor(0.8)
                Fact(symbol: "wind", color: windColor(wx), text: wx.wind).padding(.top, 2)
            } else {
                Text(ride.note ?? "").font(.system(size: 13)).lineLimit(3).minimumScaleFactor(0.8)
            }
        }
    }

    private func windColor(_ wx: Weather) -> Color {
        switch wx.windKind {
        case "head": return Brand.head
        case "tail": return Brand.tail
        default: return Brand.heroMuted
        }
    }
}

struct Fact: View {
    let symbol: String
    let color: Color
    let text: String

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: symbol).foregroundStyle(color).font(.system(size: 14)).accessibilityHidden(true)
            Text(text).font(.system(size: 14, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.8)
        }
    }
}

struct WidgetNote: View {
    let title: String
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(Brand.title(16)).lineLimit(2)
            Text(text).font(.system(size: 14)).lineLimit(4).minimumScaleFactor(0.8)
        }
    }
}
