import SwiftUI
import WidgetKit

// Widgets iPhone de Sillage (23/12/2026, demande d'Antoine). Cible « SillageWidgets », iOS 17 minimum.
// Détail : docs/notes/app-mobile-et-alertes.md, « Widgets iPhone ».
@main
struct SillageWidgetsBundle: WidgetBundle {
    var body: some Widget {
        AddPointWidget()
        RideWidget()
        RideListWidget()
        CommuteWidget()
        ForecastWidget()
    }
}

// Français, ou anglais si le téléphone est en anglais (langues déclarées dans Info.plist).
func tr(_ fr: String, _ en: String) -> String {
    let lang = Bundle.main.preferredLocalizations.first ?? "fr"
    return lang.hasPrefix("en") ? en : fr
}

// Couleurs de la charte « nette et sportive » (index.html, :root).
enum Brand {
    static let yellow = rgb(245, 180, 0)
    static let yellowInk = rgb(20, 23, 26)

    static let yellowDark = rgb(168, 122, 0)
    static let hero = rgb(14, 26, 36)
    static let heroInk = rgb(243, 245, 246)
    static let heroMuted = rgb(185, 198, 207)
    static let muted = rgb(86, 99, 110)
    static let panelDark = rgb(20, 28, 36)
    static let rain = rgb(63, 169, 224)
    static let rainDark = rgb(28, 120, 181)
    static let head = rgb(240, 105, 79)
    static let tail = rgb(47, 191, 143)
    static let side = rgb(143, 161, 173)
    static let dot = rgb(81, 98, 111)
    static let hillFar = rgb(23, 42, 56)
    static let hillNear = rgb(31, 54, 70)
    static let road = rgb(10, 19, 27)
    static let mapLand = rgb(233, 237, 228)
    static let mapWood = rgb(207, 224, 195)
    static let mapWater = rgb(169, 211, 234)
    static let logoSun = rgb(224, 162, 27)

    private static func rgb(_ r: Double, _ g: Double, _ b: Double) -> Color {
        Color(red: r / 255, green: g / 255, blue: b / 255)
    }

    static func title(_ size: CGFloat) -> Font {
        Font.custom("Sora-Bold", fixedSize: size)
    }
}
