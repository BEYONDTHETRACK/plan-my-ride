import AppIntents
import SwiftUI
import WidgetKit

// Deux widgets au choix (Antoine, 23/12/2026), sur les trois prochaines sorties réglées dans l'app (table ride_plans) :
// « Prochaine sortie » (une à la fois, flèches ; en petit, la première seulement) et « Mes trois sorties » (liste).
struct RideEntry: TimelineEntry {
    var date: Date
    let state: WidgetState<RidePayload>
    var shown = 0
    var crossing = 0.0 // change à chaque toucher du cycliste (aucune sortie prévue)
    var phase = DayPhase.day // lumière de la scène sans sortie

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
    static var title: LocalizedStringResource = "Afficher une autre sortie"
    static var isDiscoverable: Bool = false

    @Parameter(title: "Sortie") var url: String

    init() {}
    init(url: String) { self.url = url }

    func perform() async throws -> some IntentResult {
        RidePage.show(url)
        return .result()
    }
}

// Aucune sortie prévue : toucher le cycliste le fait traverser (choix d'Antoine du 01/01/2027, version 3 des maquettes).
enum RideCrossing {
    private static var file: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("widget-ride-crossing.json")
    }

    // instant du dernier toucher, 0 sinon
    static var last: Double {
        guard let file = file, let data = try? Data(contentsOf: file) else { return 0 }
        return (try? JSONDecoder().decode([Double].self, from: data))?.first ?? 0
    }

    static func start() {
        guard let file = file, let data = try? JSONEncoder().encode([Date().timeIntervalSince1970]) else { return }
        try? data.write(to: file, options: .atomic)
    }
}

// Moment de la journée pour la lumière de la scène sans sortie (demande d'Antoine du 01/01/2027) : d'après la hauteur du soleil,
// au-dessus de 6° le jour, sous −6° la nuit, entre les deux le lever ou le coucher (environ 45 min avant et après).
enum DayPhase: String {
    case night, sunrise, day, sunset
}

enum Sun {
    // Hauteur du soleil en degrés (formule courte de l'almanach ; lever et coucher justes à la minute près à Paris, vérifié).
    static func altitude(_ date: Date, lat: Double, lon: Double) -> Double {
        let rad = Double.pi / 180
        let d = date.timeIntervalSince1970 / 86400 + 2440587.5 - 2451545.0
        let g = (357.529 + 0.98560028 * d) * rad
        let l = (280.459 + 0.98564736 * d + 1.915 * sin(g) + 0.020 * sin(2 * g)) * rad
        let e = (23.439 - 0.00000036 * d) * rad
        let ascension = atan2(cos(e) * sin(l), cos(l))
        let declination = asin(sin(e) * sin(l))
        let hour = (18.697374558 + 24.06570982441908 * d) * 15 * rad + lon * rad - ascension
        return asin(sin(lat * rad) * sin(declination) + cos(lat * rad) * cos(declination) * cos(hour)) / rad
    }

    static func phase(_ date: Date, lat: Double, lon: Double) -> DayPhase {
        let now = altitude(date, lat: lat, lon: lon)
        if now > 6 { return .day }
        if now < -6 { return .night }
        return altitude(date.addingTimeInterval(600), lat: lat, lon: lon) > now ? .sunrise : .sunset
    }

    // Centre du pays d'après le fuseau horaire, ou à défaut 45° nord sur le méridien du fuseau : lever et coucher justes à une
    // demi-heure près. Aucune position n'est demandée au téléphone. Le lieu des Prévisions, plus précis, viendra avec leur widget.
    static var place: (lat: Double, lon: Double) {
        let zone = TimeZone.current
        if let known = zones[zone.identifier] { return known }
        return (45, (Double(zone.secondsFromGMT()) - zone.daylightSavingTimeOffset()) / 3600 * 15)
    }

    private static let zones: [String: (lat: Double, lon: Double)] = [
        "Europe/Paris": (46.5, 2.5), "Europe/Brussels": (50.6, 4.6), "Europe/Luxembourg": (49.7, 6.1), "Europe/Zurich": (46.8, 8.2),
        "Europe/Amsterdam": (52.2, 5.3), "Europe/Berlin": (51.0, 10.3), "Europe/Vienna": (47.6, 14.1), "Europe/Rome": (42.8, 12.5),
        "Europe/Madrid": (40.2, -3.6), "Europe/Lisbon": (39.6, -8.0), "Europe/London": (53.0, -1.5), "Europe/Dublin": (53.3, -7.9),
        "America/Montreal": (46.8, -71.2), "America/Toronto": (44.5, -79.5), "America/New_York": (40.7, -76.0)
    ]
}

struct CrossIntent: AppIntent {
    static var title: LocalizedStringResource = "Faire traverser le cycliste"
    static var isDiscoverable: Bool = false

    func perform() async throws -> some IntentResult {
        RideCrossing.start()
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
        if min(RidePage.age, Date().timeIntervalSince1970 - RideCrossing.last) < 5, let payload = WidgetAPI.cached(RidePayload.self, kind: "ride"), Date().timeIntervalSince1970 - payload.at < 3600 {
            let end = Date().addingTimeInterval(900)
            completion(Timeline(entries: entries(.ready(payload, stale: false), until: end), policy: .after(end)))
            return
        }
        Task {
            let state = await WidgetAPI.load(RidePayload.self, kind: "ride")
            var next = Date().addingTimeInterval(1800)
            if case .ready(let payload, let stale) = state { next = nextDate(payload.next, stale: stale) }
            completion(Timeline(entries: entries(state, until: next), policy: .after(next)))
        }
    }

    private func entry(_ state: WidgetState<RidePayload>) -> RideEntry {
        var shown = 0
        if case .ready(let payload, _) = state { shown = RidePage.index(in: payload.list) }
        let place = Sun.place
        return RideEntry(date: Date(), state: state, shown: shown, crossing: RideCrossing.last, phase: Sun.phase(Date(), lat: place.lat, lon: place.lon))
    }

    // L'affichage du moment, puis un de plus à chaque changement de lumière (lever, jour, coucher, nuit) jusqu'à la prochaine demande.
    private func entries(_ state: WidgetState<RidePayload>, until end: Date) -> [RideEntry] {
        let first = entry(state)
        guard case .ready(let payload, _) = state, payload.list.isEmpty else { return [first] }
        let place = Sun.place
        var list = [first]
        var date = first.date.addingTimeInterval(300)
        while date < end && list.count < 8 {
            let phase = Sun.phase(date, lat: place.lat, lon: place.lon)
            if phase != list[list.count - 1].phase {
                var next = first
                next.date = date
                next.phase = phase
                list.append(next)
            }
            date = date.addingTimeInterval(300)
        }
        return list
    }
}

struct RideWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "cc.sillage.app.ride", provider: RideProvider()) { entry in
            RideView(entry: entry, list: false)
        }
        .configurationDisplayName(tr("Prochaine sortie", "Next ride"))
        .description(tr("Tes trois prochaines sorties, une à la fois, avec des flèches pour passer de l'une à l'autre.",
                        "Your next three rides, one at a time, with arrows to move between them."))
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
    @Environment(\.widgetRenderingMode) private var mode
    let entry: RideEntry
    let list: Bool

    private var title: String { list ? tr("Mes trois sorties", "My next three rides") : tr("Prochaine sortie", "Next ride") }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .foregroundStyle(Brand.heroInk)
            .containerBackground(for: .widget) {
                if let scene = scene {
                    ZStack {
                        Image(scene).resizable().aspectRatio(contentMode: .fill)
                        // voile sombre en haut à gauche : le texte blanc reste lisible sur un ciel clair
                        LinearGradient(colors: [Color.black.opacity(0.42), Color.black.opacity(0)], startPoint: .topLeading, endPoint: .center)
                    }
                } else {
                    Brand.hero
                }
            }
            .widgetURL(link)
    }

    // Aucune sortie prévue, en couleurs : le paysage du moment en fond (illustrations de Scene.xcassets, préparées à l'avance).
    private var scene: String? {
        guard mode == .fullColor, case .ready(let payload, _) = entry.state, payload.list.isEmpty else { return nil }
        return "empty-bg-\(entry.phase.rawValue)-\(family == .systemMedium ? "m" : "s")"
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
                } else if family == .systemMedium { // liste d'une seule sortie : même vue que « Prochaine sortie », sans flèches
                    page(ride, payload.list, staleAt: stale ? payload.at : nil)
                } else {
                    small(ride, staleAt: stale ? payload.at : nil)
                }
            } else {
                RideEmpty(crossing: entry.crossing, phase: entry.phase)
            }
        }
    }

    // Une sortie à la fois, flèches pour la précédente et la suivante (version 2 des maquettes) ; toucher ailleurs ouvre la sortie.
    private func page(_ ride: RideInfo, _ rides: [RideInfo], staleAt: Double?) -> some View {
        let index = rides.firstIndex { $0.url == ride.url } ?? 0
        return HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 0) {
                Text(staleAt.map(staleText) ?? ride.whenMid ?? ride.when)
                    .font(.system(size: 13)).foregroundStyle(Brand.heroMuted).lineLimit(1).minimumScaleFactor(0.8)
                Text(ride.name)
                    .font(Brand.title(17)).lineLimit(2).minimumScaleFactor(0.75).padding(.top, 2)
                Spacer(minLength: 4)
                if let wx = ride.wx {
                    Text(wx.short).font(.system(size: 14, weight: .bold)).foregroundStyle(Brand.yellow).lineLimit(1).minimumScaleFactor(0.7)
                    Text(wx.temp).font(.system(size: 14, weight: .bold)).lineLimit(1).minimumScaleFactor(0.8)
                } else {
                    Text(ride.note ?? "").font(.system(size: 13)).lineLimit(2).minimumScaleFactor(0.8)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            VStack(spacing: 4) {
                RideTrace(shape: ride.shape, width: 3).frame(maxHeight: .infinity)
                if rides.count > 1 {
                    HStack(spacing: 0) {
                        arrow("chevron.left", to: rides[(index + rides.count - 1) % rides.count], label: tr("Sortie précédente", "Previous ride"))
                        Text("\(index + 1)/\(rides.count)").font(.system(size: 14, weight: .bold)).lineLimit(1).frame(maxWidth: .infinity)
                        arrow("chevron.right", to: rides[(index + 1) % rides.count], label: tr("Sortie suivante", "Next ride"))
                    }
                }
            }
            .frame(width: 124)
        }
    }

    // rond de 34, zone à toucher un peu plus large
    private func arrow(_ symbol: String, to ride: RideInfo, label: String) -> some View {
        Button(intent: ShowRideIntent(url: ride.url)) {
            Image(systemName: symbol)
                .font(.system(size: 14, weight: .bold))
                .frame(width: 34, height: 34)
                .background(Circle().fill(Brand.dot.opacity(0.5)))
                .frame(width: 44, height: 38)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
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

// Aucune sortie prévue : un cycliste attend sur la route. Le toucher le fait traverser en 2 secondes, durée maximale d'une animation
// de widget ; iOS n'en permet pas en boucle. Toucher le texte ouvre Sillage.
// En couleurs : paysage de montagne et cycliste illustrés, préparés à l'avance (un widget ne peut pas faire tourner de la 3D), le même
// paysage à la lumière du moment ; le fond est posé par RideView, ici l'image du cycliste seul, de la même taille, qui glisse le long
// de la route, horizontale dans l'image. Sources et fabrication des images : docs/notes/app-mobile-et-alertes.md.
// En mode teinté ou en veille, iOS aplatit les couleurs : cycliste dessiné au trait.
struct RideEmpty: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var mode
    @Environment(\.widgetContentMargins) private var margins
    @Environment(\.accessibilityReduceMotion) private var still
    let crossing: Double
    let phase: DayPhase

    private var wide: Bool { family == .systemMedium }
    private var title: String { wide ? tr("Aucune sortie prévue", "No ride planned") : tr("Aucune sortie", "No ride") }
    // En petit, la phrase entière ne tient pas sur une ligne : formule courte (demande d'Antoine du 01/01/2027).
    private var hint: String { wide ? tr("Planifie un parcours dans Sillage.", "Plan a route in Sillage.") : tr("Planifie un parcours", "Plan a route") }
    // Sur le paysage, le mot « Sillage » en blanc se perdait dans les nuages (capture d'Antoine du 01/01/2027) : il devient un badge noir
    // au logo en deux tons, à la fin de la phrase en grand, sous la phrase en petit.
    private var before: String { tr("Planifie un parcours dans", "Plan a route in") }
    private var tap: String { tr("Faire traverser le cycliste", "Send the cyclist across") }

    var body: some View {
        if mode == .fullColor {
            scene
        } else {
            drawn
        }
    }

    private var scene: some View {
        ZStack(alignment: .topLeading) {
            GeometryReader { geo in
                let go = geo.size.width
                ZStack(alignment: .bottom) {
                    Image("empty-rider-\(phase.rawValue)-\(wide ? "m" : "s")")
                        .resizable().aspectRatio(contentMode: .fill)
                        .frame(width: geo.size.width, height: geo.size.height)
                        .id(crossing) // un nouveau cycliste entre à gauche pendant que l'autre sort à droite
                        .transition(.asymmetric(insertion: .offset(x: -go, y: 0), removal: .offset(x: go, y: 0)))
                        .accessibilityHidden(true)
                    Button(intent: CrossIntent()) {
                        Color.clear.contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .frame(height: geo.size.height * 0.6)
                    .accessibilityLabel(tap)
                }
                .animation(still ? nil : .easeInOut(duration: 2), value: crossing)
            }
            .padding(.top, -margins.top)
            .padding(.leading, -margins.leading)
            .padding(.trailing, -margins.trailing)
            .padding(.bottom, -margins.bottom)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(Brand.title(16)).lineLimit(1).minimumScaleFactor(0.8)
                if wide {
                    HStack(spacing: 6) {
                        Text(before).font(.system(size: 14)).lineLimit(1).minimumScaleFactor(0.8)
                        SillageBadge(small: false)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(hint)
                } else {
                    Text(hint).font(.system(size: 12)).lineLimit(1).minimumScaleFactor(0.8)
                    SillageBadge(small: true).padding(.top, 2)
                }
            }
            .foregroundStyle(Color.white)
            .shadow(color: Color.black.opacity(0.5), radius: 3, x: 0, y: 1)
        }
    }

    private var drawn: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(Brand.title(16)).lineLimit(1).minimumScaleFactor(0.8)
            Text(hint).font(.system(size: wide ? 14 : 12)).foregroundStyle(Brand.heroMuted).lineLimit(1).minimumScaleFactor(0.8)
            Spacer(minLength: 0)
            Button(intent: CrossIntent()) {
                ZStack {
                    Scenery(plain: true)
                    Rider(place: wide ? 0.74 : 0.5, scale: wide ? 1.75 : 1.6)
                        .id(crossing)
                        .transition(.asymmetric(insertion: .move(edge: .leading), removal: .move(edge: .trailing)))
                }
                .animation(still ? nil : .easeInOut(duration: 2), value: crossing)
                .frame(height: 76)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(tap)
            .padding(.leading, -margins.leading)
            .padding(.trailing, -margins.trailing)
            .padding(.bottom, -margins.bottom)
        }
    }
}

// Route du cycliste dessiné au trait (mode teinté) ; collines gardées pour un usage en couleurs.
struct Scenery: View {
    let plain: Bool

    var body: some View {
        Canvas { context, size in
            let road = size.height - 21
            func hills(_ height: (Double) -> Double, _ color: Color) {
                var path = Path()
                path.move(to: CGPoint(x: 0, y: size.height))
                for x in stride(from: 0.0, through: Double(size.width) + 4, by: 4) { path.addLine(to: CGPoint(x: x, y: height(x))) }
                path.addLine(to: CGPoint(x: size.width + 4, y: size.height))
                path.closeSubpath()
                context.fill(path, with: .color(color))
            }
            if !plain {
                hills({ 22 + 10 * sin($0 / 34) + 6 * sin($0 / 17 + 1) }, Brand.hillFar)
                hills({ 38 + 6 * sin($0 / 25 + 2) }, Brand.hillNear)
                context.fill(Path(CGRect(x: 0, y: road, width: size.width, height: 21)), with: .color(Brand.road))
            }
            context.fill(Path(CGRect(x: 0, y: road, width: size.width, height: 2)), with: .color(Brand.dot))
        }
        .accessibilityHidden(true)
    }
}

// Cycliste de profil, même dessin que la rose des vents de l'app ; `place` = position dans la largeur, roues sur la route.
struct Rider: View {
    let place: Double
    let scale: Double

    var body: some View {
        Canvas { context, size in
            var c = context
            c.translateBy(x: size.width * place, y: size.height - 21)
            c.scaleBy(x: scale, y: scale)
            c.translateBy(x: 0, y: -11)
            func line(_ d: String, _ width: CGFloat, _ color: Color = Brand.heroInk) {
                c.stroke(draw(d), with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
            }
            for x in [-8.5, 8.5] {
                c.stroke(Path(ellipseIn: CGRect(x: x - 5.2, y: -0.2, width: 10.4, height: 10.4)), with: .color(Brand.heroInk), style: StrokeStyle(lineWidth: 1.3))
            }
            line("M -1.2 -8.2 L -1.6 -0.6 L 2.6 3.6", 1.9, Brand.heroMuted)
            line("M -8.5 5 L -3 -3 L 5.8 -3.4 L 0 5 L -8.5 5 M -3 -3 L 0 5 M -3.5 -5 L -3 -3 M 8.5 5 L 5.5 -5 L 8.6 -5.4 L 9 -3.3", 1.2)
            line("M -3.2 -7.2 L 2.4 -2.8 L -0.6 6.2 L 1.6 6.6", 2.1)
            line("M 5 -12.2 L 8.4 -5.8", 1.7)
            line("M -3 -7.6 L 4.6 -12.4", 3.8, Brand.yellow)
            c.fill(Path(ellipseIn: CGRect(x: 5.2, y: -17.5, width: 4.2, height: 4.2)), with: .color(Brand.heroInk))
            c.fill(draw("M 4.1 -15.5 C 4.4 -19.6 10.2 -19.8 10.6 -16 Z"), with: .color(Brand.yellow))
        }
        .accessibilityHidden(true)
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
