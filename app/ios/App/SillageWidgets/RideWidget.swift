import AppIntents
import SwiftUI
import WidgetKit

// Deux widgets au choix (Antoine, 23/12/2026), sur les trois prochaines sorties réglées dans l'app (table ride_plans) :
// « Prochaine sortie » (une à la fois, trois points en bas ; en petit, la première seulement) et « Mes trois sorties » (liste).
struct RideEntry: TimelineEntry {
    let date: Date
    let state: WidgetState<RidePayload>
    var shown = 0

    // Aperçu de la galerie : sorties et tracés inventés.
    static let sample: RideEntry = {
        func ride(_ name: String, _ mid: String, _ short: String, _ sky: String, _ dry: String, _ temp: String, _ phase: Double) -> RideInfo {
            RideInfo(name: name, when: mid, whenShort: short, url: "cc.sillage.app://ride", note: nil,
                     wx: Weather(lvl: 0, txt: dry, short: dry, temp: temp, rain: "0 mm", wind: "9 km/h", windKind: "side", sky: sky),
                     whenMid: mid, shape: sampleShape(phase))
        }
        let rides = [
            ride(tr("Tour du lac d'Annecy", "Lake Annecy loop"), tr("Samedi 26, 9:00", "Saturday 26, 9:00"), tr("Sam. 26, 9:00", "Sat 26, 9:00"),
                 "sun", tr("Au sec", "Dry"), tr("12 à 18 °C", "12 to 18 °C"), 0),
            ride("Col des Aravis", tr("Dimanche 27, 8:30", "Sunday 27, 8:30"), tr("Dim. 27, 8:30", "Sun 27, 8:30"),
                 "cloud", tr("Au sec, frais", "Dry, chilly"), tr("6 à 14 °C", "6 to 14 °C"), 1.7),
            ride(tr("Boucle du soir", "Evening loop"), tr("Mardi 29, 18:00", "Tuesday 29, 18:00"), tr("Mar. 29, 18:00", "Tue 29, 18:00"),
                 "rain", tr("Quelques gouttes", "A few drops"), tr("9 à 11 °C", "9 to 11 °C"), 3.1)
        ]
        return RideEntry(date: Date(), state: .ready(RidePayload(at: 0, next: 0, ride: rides[0], rides: rides), stale: false))
    }()

    private static func sampleShape(_ phase: Double) -> RideShape {
        var points: [Double] = []
        for i in 0...36 {
            let a = Double(i) / 36 * 2 * Double.pi
            let r = 0.78 + 0.13 * sin(2 * a + phase) + 0.07 * sin(5 * a + phase)
            points.append(500 + 500 * r * cos(a))
            points.append(360 + 360 * r * sin(a))
        }
        return RideShape(w: 1000, h: 720, p: points, k: "tttttttttsssshhhhhhhhhhhhhssssstttttt")
    }
}

// Sortie affichée dans « Prochaine sortie » : gardée une heure après un toucher, ensuite retour à la première.
// Dans un petit fichier plutôt que UserDefaults, qu'Apple demande de justifier dans un manifeste de confidentialité.
enum RidePage {
    private struct Saved: Codable {
        let url: String
        let at: Double
    }

    private static var file: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("widget-ride-page.json")
    }

    private static func read() -> Saved? {
        guard let file = file, let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Saved.self, from: data)
    }

    static func show(_ url: String) {
        guard let file = file, let data = try? JSONEncoder().encode(Saved(url: url, at: Date().timeIntervalSince1970)) else { return }
        try? data.write(to: file, options: .atomic)
    }

    // secondes depuis le dernier toucher
    static var age: Double { Date().timeIntervalSince1970 - (read()?.at ?? 0) }

    static func index(in rides: [RideInfo]) -> Int {
        guard let saved = read(), Date().timeIntervalSince1970 - saved.at < 3600 else { return 0 }
        return rides.firstIndex { $0.url == saved.url } ?? 0
    }
}

struct ShowRideIntent: AppIntent {
    static var title: LocalizedStringResource = "Afficher la sortie suivante"
    static var isDiscoverable: Bool = false

    @Parameter(title: "Sortie") var url: String

    init() {}
    init(url: String) { self.url = url }

    func perform() async throws -> some IntentResult {
        RidePage.show(url)
        return .result()
    }
}

struct RideProvider: TimelineProvider {
    func placeholder(in context: Context) -> RideEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (RideEntry) -> Void) {
        if context.isPreview { completion(.sample); return } // galerie des widgets
        Task { completion(entry(await WidgetAPI.load(RidePayload.self, kind: "ride"))) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<RideEntry>) -> Void) {
        // juste après un toucher : dernière réponse gardée, si elle a moins d'une heure
        if RidePage.age < 5, let payload = WidgetAPI.cached(RidePayload.self, kind: "ride"), Date().timeIntervalSince1970 - payload.at < 3600 {
            completion(Timeline(entries: [entry(.ready(payload, stale: false))], policy: .after(Date().addingTimeInterval(900))))
            return
        }
        Task {
            let state = await WidgetAPI.load(RidePayload.self, kind: "ride")
            var next = Date().addingTimeInterval(1800)
            if case .ready(let payload, let stale) = state { next = nextDate(payload.next, stale: stale) }
            completion(Timeline(entries: [entry(state)], policy: .after(next)))
        }
    }

    private func entry(_ state: WidgetState<RidePayload>) -> RideEntry {
        var shown = 0
        if case .ready(let payload, _) = state { shown = RidePage.index(in: payload.list) }
        return RideEntry(date: Date(), state: state, shown: shown)
    }
}

struct RideWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "cc.sillage.app.ride", provider: RideProvider()) { entry in
            RideView(entry: entry, list: false)
        }
        .configurationDisplayName(tr("Prochaine sortie", "Next ride"))
        .description(tr("Tes trois prochaines sorties, une à la fois : touche la trace pour passer à la suivante.",
                        "Your next three rides, one at a time: tap the route to see the next one."))
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct RideListWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "cc.sillage.app.ride-list", provider: RideProvider()) { entry in
            RideView(entry: entry, list: true)
        }
        .configurationDisplayName(tr("Mes trois sorties", "My next three rides"))
        .description(tr("Tes trois prochaines sorties et leur météo, en liste.", "Your next three rides and their weather, as a list."))
        .supportedFamilies([.systemMedium])
    }
}

struct RideView: View {
    @Environment(\.widgetFamily) private var family
    let entry: RideEntry
    let list: Bool

    private var title: String { list ? tr("Mes trois sorties", "My next three rides") : tr("Prochaine sortie", "Next ride") }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .foregroundStyle(Brand.heroInk)
            .containerBackground(for: .widget) { Brand.hero }
            .widgetURL(link)
    }

    private var link: URL? {
        if case .ready(let payload, _) = entry.state, let ride = shown(payload.list) { return URL(string: ride.url) }
        return URL(string: "cc.sillage.app://ride")
    }

    // le petit widget montre toujours la première
    private func shown(_ rides: [RideInfo]) -> RideInfo? {
        let index = family == .systemMedium && !list ? entry.shown : 0
        return rides.indices.contains(index) ? rides[index] : rides.first
    }

    @ViewBuilder private var content: some View {
        switch entry.state {
        case .signedOut:
            WidgetNote(title: title, text: tr("Ouvre Sillage et connecte-toi.", "Open Sillage and sign in."))
        case .offline:
            WidgetNote(title: title, text: tr("Météo indisponible pour l'instant.", "Weather unavailable right now."))
        case .ready(let payload, let stale):
            if let ride = shown(payload.list) {
                if list && payload.list.count > 1 {
                    rows(payload.list, staleAt: stale ? payload.at : nil)
                } else if family == .systemMedium { // liste d'une seule sortie : même vue que « Prochaine sortie », sans points
                    page(ride, payload.list, staleAt: stale ? payload.at : nil)
                } else {
                    small(ride, staleAt: stale ? payload.at : nil)
                }
            } else {
                WidgetNote(title: title, text: tr("Règle le jour et l'heure d'un parcours dans Sillage.", "Set a day and time for a route in Sillage."))
            }
        }
    }

    // Une sortie à la fois. Toucher la trace ou les points : la suivante ; ailleurs : la sortie s'ouvre dans l'app.
    private func page(_ ride: RideInfo, _ rides: [RideInfo], staleAt: Double?) -> some View {
        let index = rides.firstIndex { $0.url == ride.url } ?? 0
        let next = rides[(index + 1) % rides.count]
        return VStack(spacing: 0) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(staleAt.map(staleText) ?? ride.whenMid ?? ride.when)
                        .font(.system(size: 13)).foregroundStyle(Brand.heroMuted).lineLimit(1).minimumScaleFactor(0.8)
                    Text(ride.name)
                        .font(Brand.title(17)).lineLimit(2).minimumScaleFactor(0.75).padding(.top, 2)
                    Spacer(minLength: 4)
                    if let wx = ride.wx {
                        HStack(spacing: 8) {
                            Image(systemName: wx.skySymbol).font(.system(size: 19)).foregroundStyle(skyColor(wx.sky)).accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 0) {
                                Text(wx.short).font(.system(size: 14, weight: .bold)).foregroundStyle(Brand.yellow).lineLimit(1).minimumScaleFactor(0.7)
                                Text(wx.temp).font(.system(size: 14, weight: .bold)).lineLimit(1).minimumScaleFactor(0.8)
                            }
                        }
                    } else {
                        Text(ride.note ?? "").font(.system(size: 13)).lineLimit(2).minimumScaleFactor(0.8)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                if rides.count > 1 {
                    Button(intent: ShowRideIntent(url: next.url)) {
                        RideTrace(shape: ride.shape, width: 3).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .frame(width: 130)
                    .accessibilityLabel(tr("Sortie suivante", "Next ride"))
                } else {
                    RideTrace(shape: ride.shape, width: 3).frame(width: 130)
                }
            }
            if rides.count > 1 {
                Button(intent: ShowRideIntent(url: next.url)) {
                    HStack(spacing: 9) {
                        ForEach(0..<rides.count, id: \.self) { i in
                            Circle().fill(i == index ? Brand.yellow : Brand.dot).frame(width: 8, height: 8)
                        }
                    }
                    .padding(.top, 8)
                    .frame(maxWidth: .infinity)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHidden(true) // même action que la trace
            }
        }
    }

    // Les trois ensemble, ou deux lignes plus grandes ; toucher une ligne ouvre cette sortie.
    private func rows(_ rides: [RideInfo], staleAt: Double?) -> some View {
        let two = rides.count == 2
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(rides.prefix(3).enumerated()), id: \.offset) { _, ride in
                Link(destination: URL(string: ride.url) ?? URL(string: "cc.sillage.app://ride")!) {
                    HStack(spacing: 12) {
                        RideTrace(shape: ride.shape, width: two ? 2.5 : 2).frame(width: two ? 64 : 46, height: two ? 50 : 34)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(ride.name).font(.system(size: two ? 15 : 14, weight: .bold)).lineLimit(two ? 2 : 1).minimumScaleFactor(0.85)
                            Text(ride.whenMid ?? ride.when).font(.system(size: 13)).foregroundStyle(Brand.heroMuted).lineLimit(1)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        if let wx = ride.wx {
                            VStack(alignment: .trailing, spacing: 1) {
                                Image(systemName: wx.skySymbol).font(.system(size: 15)).foregroundStyle(skyColor(wx.sky)).accessibilityHidden(true)
                                Text(wx.temp).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                            }
                        }
                    }
                    .frame(maxHeight: .infinity) // hauteur partagée entre les lignes
                }
            }
            if let staleAt = staleAt {
                Text(staleText(staleAt)).font(.system(size: 11)).foregroundStyle(Brand.heroMuted).lineLimit(1).padding(.top, 2)
            }
        }
    }

    private func skyColor(_ sky: String) -> Color {
        switch sky {
        case "sun", "moon": return Brand.yellow
        case "rain", "snow": return Brand.rain
        default: return Brand.heroMuted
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

// Trace en couleurs du vent : rouge de face, vert dans le dos, gris de côté ou inconnu ; rond jaune au départ.
struct RideTrace: View {
    let shape: RideShape?
    let width: CGFloat

    var body: some View {
        Canvas { context, size in
            guard let shape = shape, shape.p.count >= 4 else { return }
            let margin = width * 1.5 + 2
            let scale = min((size.width - 2 * margin) / max(shape.w, 1), (size.height - 2 * margin) / max(shape.h, 1))
            let left = (size.width - shape.w * scale) / 2, top = (size.height - shape.h * scale) / 2
            let count = shape.p.count / 2
            func point(_ i: Int) -> CGPoint { CGPoint(x: left + shape.p[2 * i] * scale, y: top + shape.p[2 * i + 1] * scale) }
            let kinds = Array(shape.k)
            func kind(_ i: Int) -> Character { i < kinds.count ? kinds[i] : "s" }
            let style = StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round)
            var i = 0
            while i < count - 1 {
                let current = kind(i)
                var path = Path()
                path.move(to: point(i))
                while i < count - 1 && kind(i) == current {
                    i += 1
                    path.addLine(to: point(i))
                }
                context.stroke(path, with: .color(current == "h" ? Brand.head : current == "t" ? Brand.tail : Brand.side), style: style)
            }
            let start = point(0), r = width + 1
            context.fill(Path(ellipseIn: CGRect(x: start.x - r - 1.5, y: start.y - r - 1.5, width: 2 * r + 3, height: 2 * r + 3)), with: .color(Brand.hero))
            context.fill(Path(ellipseIn: CGRect(x: start.x - r, y: start.y - r, width: 2 * r, height: 2 * r)), with: .color(Brand.yellow))
        }
        .accessibilityHidden(true)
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
