import SwiftUI
import WidgetKit

// « Prévisions » (choix d'Antoine du 01/01/2027, version 2 des maquettes) : le meilleur jour pour rouler, surligné dans la semaine.
// Même calcul que la page Prévisions, fait par la fonction `widget`.
struct ForecastEntry: TimelineEntry {
    enum Content {
        case loaded(WidgetState<ForecastPayload>)
        case noPlace
    }

    let date: Date
    let content: Content

    // Aperçu de la galerie : météo inventée.
    static let sample: ForecastEntry = {
        let skies = ["cloud", "rain", "rain", "cloud", "sun", "sun", "cloud"]
        let labels = tr("Ven.,Sam.,Dim.,Lun.,Mar.,Mer.,Jeu.", "Fri,Sat,Sun,Mon,Tue,Wed,Thu").split(separator: ",").map(String.init)
        let days = labels.indices.map { ForecastDay(label: labels[$0], sky: skies[$0], best: $0 == 4) }
        let best = ForecastBest(day: tr("Mardi", "Tuesday"), slot: tr("après-midi", "afternoon"), short: tr("Au sec", "Dry"), txt: tr("Au sec, vent faible", "Dry, light wind"), temp: tr("12 à 18 °C", "12 to 18 °C"),
                                wind: tr("Après-midi, vent 6 km/h", "Afternoon, wind 6 km/h"), sky: "sun")
        return ForecastEntry(date: Date(), content: .loaded(.ready(
            ForecastPayload(at: 0, next: 0, place: "Annecy", head: tr("Meilleur jour", "Best day"), best: best, note: nil, days: days), stale: false)))
    }()
}

struct ForecastProvider: TimelineProvider {
    func placeholder(in context: Context) -> ForecastEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (ForecastEntry) -> Void) {
        if context.isPreview { completion(.sample); return }
        Task { completion(await entry()) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<ForecastEntry>) -> Void) {
        Task {
            let entry = await entry()
            var next = Date().addingTimeInterval(1800)
            if case .loaded(.ready(let payload, let stale)) = entry.content { next = nextDate(payload.next, stale: stale) }
            completion(Timeline(entries: [entry], policy: .after(next)))
        }
    }

    private func entry() async -> ForecastEntry {
        guard WidgetToken.read() != nil else { return ForecastEntry(date: Date(), content: .loaded(.signedOut)) }
        guard let place = WidgetPlace.read() else { return ForecastEntry(date: Date(), content: .noPlace) }
        let extra: [String: Any] = ["name": place.name, "lat": place.lat, "lon": place.lon, "lang": place.lang, "mi": place.mi, "f": place.f]
        return ForecastEntry(date: Date(), content: .loaded(await WidgetAPI.load(ForecastPayload.self, kind: "forecast", extra: extra)))
    }
}

struct ForecastWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "cc.sillage.app.forecast", provider: ForecastProvider()) { entry in
            ForecastView(entry: entry)
        }
        .configurationDisplayName(tr("Prévisions", "Forecast"))
        .description(tr("Le meilleur jour pour rouler parmi les prochains jours.", "The best day to ride in the coming days."))
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct ForecastView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var mode
    let entry: ForecastEntry

    private var title: String { tr("Prévisions", "Forecast") }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .foregroundStyle(Brand.heroInk)
            .containerBackground(for: .widget) { Brand.hero }
            .widgetURL(URL(string: "cc.sillage.app://forecast?open=fc"))
    }

    @ViewBuilder private var content: some View {
        switch entry.content {
        case .noPlace:
            WidgetNote(title: title, text: tr("Choisis un lieu dans la page Prévisions de Sillage.", "Choose a place on the Forecast page in Sillage."))
        case .loaded(.signedOut):
            WidgetNote(title: title, text: tr("Ouvre Sillage et connecte-toi.", "Open Sillage and sign in."))
        case .loaded(.offline):
            WidgetNote(title: title, text: tr("Météo indisponible pour l'instant.", "Weather unavailable right now."))
        case .loaded(.ready(let payload, let stale)):
            if family == .systemMedium {
                medium(payload, stale: stale)
            } else {
                small(payload, stale: stale)
            }
        }
    }

    private func caption(_ payload: ForecastPayload, stale: Bool) -> some View {
        let text = stale ? staleText(payload.at)
            : family == .systemMedium && !payload.place.isEmpty ? tr("\(payload.head) à \(payload.place)", "\(payload.head) in \(payload.place)") : payload.head
        return Text(text).font(.system(size: 13)).foregroundStyle(Brand.heroMuted).lineLimit(1).minimumScaleFactor(0.8)
    }

    private func small(_ payload: ForecastPayload, stale: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            caption(payload, stale: stale)
            if let best = payload.best {
                Text(best.day).font(Brand.title(20)).lineLimit(1).minimumScaleFactor(0.7).padding(.top, 1)
                Spacer(minLength: 4)
                HStack(spacing: 9) {
                    Image(systemName: skyIcon(best.sky)).font(.system(size: 22)).foregroundStyle(skyColor(best.sky)).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(best.short).font(.system(size: 14, weight: .bold)).foregroundStyle(Brand.yellow).lineLimit(1).minimumScaleFactor(0.7)
                        Text(best.temp).font(.system(size: 14, weight: .bold)).lineLimit(1).minimumScaleFactor(0.7)
                    }
                }
                Spacer(minLength: 4)
                Text(best.wind).font(.system(size: 13)).foregroundStyle(Brand.heroMuted).lineLimit(1).minimumScaleFactor(0.8)
            } else {
                Text(payload.note ?? "").font(.system(size: 14, weight: .bold)).lineLimit(4).minimumScaleFactor(0.8).padding(.top, 4)
            }
        }
    }

    private func medium(_ payload: ForecastPayload, stale: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .bottom, spacing: 12) {
                VStack(alignment: .leading, spacing: 1) {
                    caption(payload, stale: stale)
                    if let best = payload.best {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(best.day).font(Brand.title(20)).lineLimit(1).minimumScaleFactor(0.7)
                            Text(best.slot).font(.system(size: 13)).foregroundStyle(Brand.heroMuted).lineLimit(1).minimumScaleFactor(0.8)
                        }
                    } else {
                        Text(payload.note ?? "").font(Brand.title(15)).lineLimit(2).minimumScaleFactor(0.7)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if let best = payload.best {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(best.txt).font(.system(size: 14, weight: .bold)).foregroundStyle(Brand.yellow).lineLimit(1).minimumScaleFactor(0.7)
                        Text(best.temp).font(.system(size: 14, weight: .bold)).lineLimit(1)
                    }
                }
            }
            Spacer(minLength: 6)
            HStack(spacing: 0) {
                ForEach(Array(payload.days.prefix(7).enumerated()), id: \.offset) { _, day in dayCell(day) }
            }
        }
    }

    // En mode teinté, iOS aplatit les couleurs : le jour choisi est souligné au lieu d'être sur fond jaune.
    private func dayCell(_ day: ForecastDay) -> some View {
        let filled = day.best && mode == .fullColor
        return VStack(spacing: 4) {
            Text(day.label).font(.system(size: 12, weight: day.best ? .bold : .regular)).lineLimit(1).minimumScaleFactor(0.8)
                .foregroundStyle(filled ? Brand.hero : Brand.heroMuted)
            Image(systemName: skyIcon(day.sky)).font(.system(size: 16)).foregroundStyle(filled ? Brand.hero : skyColor(day.sky)).frame(height: 20)
            if day.best && !filled {
                Rectangle().fill(Brand.heroInk).frame(width: 18, height: 2)
            }
        }
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity)
        .background(RoundedRectangle(cornerRadius: 10).fill(filled ? Brand.yellow : Color.clear))
    }
}

func skyColor(_ sky: String) -> Color {
    switch sky {
    case "sun", "moon", "part": return Brand.yellow
    case "rain", "snow", "storm": return Brand.rain
    default: return Brand.heroMuted
    }
}
