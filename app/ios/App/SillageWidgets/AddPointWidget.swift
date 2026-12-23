import SwiftUI
import WidgetKit

// « Ajouter un point » : petit carré, repère posé sur une carte dessinée, logo en haut à gauche. Un toucher ouvre l'app sur la Carte, à la position du téléphone,
// à la première étape de l'ajout (cc.sillage.app://poi → native.js → window.sillagePoi).
struct AddPointEntry: TimelineEntry {
    let date: Date
}

struct AddPointProvider: TimelineProvider {
    func placeholder(in context: Context) -> AddPointEntry {
        AddPointEntry(date: Date())
    }

    func getSnapshot(in context: Context, completion: @escaping (AddPointEntry) -> Void) {
        completion(AddPointEntry(date: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<AddPointEntry>) -> Void) {
        // Rien à mettre à jour : une seule entrée, jamais rechargée.
        completion(Timeline(entries: [AddPointEntry(date: Date())], policy: .never))
    }
}

struct AddPointWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "cc.sillage.app.add-point", provider: AddPointProvider()) { _ in
            AddPointView()
        }
        .configurationDisplayName(tr("Ajouter un point", "Add a point"))
        .description(tr("Ouvre la carte à ta position pour ajouter un point utile.",
                        "Open the map at your location to add a useful point."))
        .supportedFamilies([.systemSmall])
        .contentMarginsDisabled() // le dessin va jusqu'au bord
    }
}

struct AddPointView: View {
    @Environment(\.widgetRenderingMode) private var mode

    var body: some View {
        content
            .containerBackground(for: .widget) { mode == .fullColor ? Brand.yellowInk : Brand.yellow }
            .widgetURL(URL(string: "cc.sillage.app://poi"))
    }

    @ViewBuilder private var content: some View {
        if mode == .fullColor {
            ZStack(alignment: .bottom) {
                PointMap().accessibilityHidden(true)
                Text(tr("Ajouter un point", "Add a point"))
                    .font(Brand.title(14))
                    .foregroundStyle(Color.white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .padding(.horizontal, 10)
                    .padding(.bottom, 14)
            }
        } else {
            // Écran d'accueil teinté, veille de nuit : une seule couleur, la carte deviendrait un aplat. Repère et texte seuls.
            VStack(alignment: .leading, spacing: 0) {
                PinPlus()
                    .stroke(Color.white, style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
                    .frame(width: 32, height: 42)
                    .padding(2)
                    .widgetAccentable()
                    .accessibilityHidden(true)
                Spacer(minLength: 8)
                Text(tr("Ajouter\nun point ici", "Add a point\nhere"))
                    .font(Brand.title(18))
                    .foregroundStyle(Color.white)
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .padding(16)
        }
    }
}

// Carte dessinée (choix d'Antoine du 23/12/2026) : pas la vraie position. Tracée dans un cadre de 158 × 158, puis mise à l'échelle.
struct PointMap: View {
    var body: some View {
        Canvas { context, size in
            var c = context
            c.scaleBy(x: size.width / 158, y: size.height / 158)
            func fill(_ d: String, _ color: Color) { c.fill(draw(d), with: .color(color)) }
            func line(_ d: String, _ color: Color, _ width: CGFloat) {
                c.stroke(draw(d), with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
            }
            fill("M -5 -5 L 163 -5 L 163 163 L -5 163 Z", Brand.mapLand)
            fill("M 92 -5 C 84 24 112 40 104 66 C 96 92 126 104 163 108 L 163 -5 Z", Brand.mapWood)
            line("M -5 96 C 28 84 40 112 70 108 C 100 104 118 134 124 163", Brand.mapWater, 13)
            line("M -5 48 C 34 40 52 72 80 72 C 108 72 130 40 163 46", Color.white, 7)
            line("M 42 -5 C 36 26 58 40 50 74 C 42 108 30 128 38 163", Color.white, 7)
            line("M 80 72 C 92 86 84 100 100 122", Color.white, 7)
            line("M -5 130 C 26 122 34 88 50 74 C 66 60 66 72 80 72", Brand.yellowInk, 4)
            let pin = "M 80 75 C 80 75 58 56 58 39 C 58 26.8 67.8 17 80 17 C 92.2 17 102 26.8 102 39 C 102 56 80 75 80 75 Z"
            fill(pin, Brand.yellow)
            line(pin, Brand.yellowInk, 3)
            line("M 80 30 L 80 48 M 71 39 L 89 39", Brand.yellowInk, 4)
            fill("M -5 115 L 163 115 L 163 163 L -5 163 Z", Brand.yellowInk)
            c.translateBy(x: 9, y: 11)
            c.scaleBy(x: 0.3, y: 0.3)
            logo(&c)
        }
    }

    // Logo « nuage roulant », même dessin que l'en-tête de l'app (cadre de 110 × 100).
    private func logo(_ c: inout GraphicsContext) {
        func round(_ width: CGFloat) -> StrokeStyle { StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round) }
        var cloud = Path(ellipseIn: CGRect(x: 29, y: 41, width: 30, height: 30))
        cloud.addRoundedRect(in: CGRect(x: 18, y: 58, width: 56, height: 16), cornerSize: CGSize(width: 8, height: 8))
        let hole = Path(ellipseIn: CGRect(x: 39, y: 17, width: 62, height: 62))
        c.fill(cloud.subtracting(hole), with: .color(Brand.hero))
        c.stroke(Path(ellipseIn: CGRect(x: 44, y: 22, width: 52, height: 52)), with: .color(Brand.hero), style: round(8))
        c.stroke(draw("M 82 48 L 87 48 M 78.5 56.5 L 82 60 M 70 60 L 70 65 M 61.5 56.5 L 58 60 M 58 48 L 53 48 M 61.5 39.5 L 58 36 M 70 36 L 70 31 M 78.5 39.5 L 82 36"),
                 with: .color(Brand.logoSun), style: round(3.5))
        c.fill(Path(ellipseIn: CGRect(x: 62, y: 40, width: 16, height: 16)), with: .color(Brand.logoSun))
        c.stroke(draw("M 28 82 L 25 91 M 41 82 L 38 91 M 54 82 L 51 91"), with: .color(Brand.rainDark), style: round(5))
    }
}

// Tracé écrit comme en SVG : M, L, C et Z, coordonnées absolues, tout séparé par des espaces.
private func draw(_ d: String) -> Path {
    var path = Path()
    let t = d.split(separator: " ")
    var i = 0
    func point(_ k: Int) -> CGPoint {
        CGPoint(x: Double(t[i + k]) ?? 0, y: Double(t[i + k + 1]) ?? 0)
    }
    while i < t.count {
        switch t[i] {
        case "M": path.move(to: point(1)); i += 3
        case "L": path.addLine(to: point(1)); i += 3
        case "C": path.addCurve(to: point(5), control1: point(1), control2: point(3)); i += 7
        default: path.closeSubpath(); i += 1
        }
    }
    return path
}

// Repère avec un plus, tracé dans un cadre de 14 × 19 (même dessin que la maquette).
struct PinPlus: Shape {
    func path(in rect: CGRect) -> Path {
        let k = min(rect.width / 14, rect.height / 19)
        func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: rect.minX + x * k, y: rect.minY + y * k)
        }
        var p = Path()
        p.move(to: pt(7, 19))
        p.addCurve(to: pt(0, 7), control1: pt(7, 19), control2: pt(0, 12.7))
        p.addArc(center: pt(7, 7), radius: 7 * k, startAngle: .degrees(180), endAngle: .degrees(360), clockwise: false)
        p.addCurve(to: pt(7, 19), control1: pt(14, 12.7), control2: pt(7, 19))
        p.closeSubpath()
        p.move(to: pt(7, 4))
        p.addLine(to: pt(7, 10))
        p.move(to: pt(4, 7))
        p.addLine(to: pt(10, 7))
        return p
    }
}
