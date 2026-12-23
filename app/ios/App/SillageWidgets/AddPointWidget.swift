import SwiftUI
import WidgetKit

// « Ajouter un point ici » : petit carré. Un toucher ouvre l'app sur la Carte, à la position du téléphone,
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
    }
}

struct AddPointView: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            PinPlus()
                .stroke(Brand.yellowInk, style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
                .frame(width: 32, height: 42)
                .padding(2)
                .widgetAccentable()
                .accessibilityHidden(true)
            Spacer(minLength: 8)
            Text(tr("Ajouter\nun point ici", "Add a point\nhere"))
                .font(Brand.title(18))
                .foregroundStyle(Brand.yellowInk)
                .lineLimit(2)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .containerBackground(for: .widget) { Brand.yellow }
        .widgetURL(URL(string: "cc.sillage.app://poi"))
    }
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
