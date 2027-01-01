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
    static let badge = rgb(7, 9, 12)

    private static func rgb(_ r: Double, _ g: Double, _ b: Double) -> Color {
        Color(red: r / 255, green: g / 255, blue: b / 255)
    }

    static func title(_ size: CGFloat) -> Font {
        Font.custom("Sora-Bold", fixedSize: size)
    }
}

// Logo « nuage roulant », même dessin que l'en-tête de l'app (cadre de 110 × 100) ; les couleurs sont données par l'appelant.
func sillageMark(_ c: inout GraphicsContext, ink: Color, sun: Color, rain: Color) {
    func round(_ width: CGFloat) -> StrokeStyle { StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round) }
    var cloud = Path(ellipseIn: CGRect(x: 29, y: 41, width: 30, height: 30))
    cloud.addRoundedRect(in: CGRect(x: 18, y: 58, width: 56, height: 16), cornerSize: CGSize(width: 8, height: 8))
    let hole = Path(ellipseIn: CGRect(x: 39, y: 17, width: 62, height: 62))
    c.fill(cloud.subtracting(hole), with: .color(ink))
    c.stroke(Path(ellipseIn: CGRect(x: 44, y: 22, width: 52, height: 52)), with: .color(ink), style: round(8))
    c.stroke(draw("M 82 48 L 87 48 M 78.5 56.5 L 82 60 M 70 60 L 70 65 M 61.5 56.5 L 58 60 M 58 48 L 53 48 M 61.5 39.5 L 58 36 M 70 36 L 70 31 M 78.5 39.5 L 82 36"),
             with: .color(sun), style: round(3.5))
    c.fill(Path(ellipseIn: CGRect(x: 62, y: 40, width: 16, height: 16)), with: .color(sun))
    c.stroke(draw("M 28 82 L 25 91 M 41 82 L 38 91 M 54 82 L 51 91"), with: .color(rain), style: round(5))
}

// Badge Sillage : logo en deux tons (blanc et jaune) et nom en blanc sur une pastille noire, pour rester lisible posé sur une image
// (demande d'Antoine du 01/01/2027 : le mot « Sillage » se perdait sur le paysage du widget sans sortie prévue).
// Le nom est tracé, pas écrit : la police du logo (Archivo 800) n'est pas embarquée dans le widget, seule Sora-Bold l'est.
struct SillageBadge: View {
    let small: Bool

    private var height: CGFloat { small ? 18 : 20 }
    private var mark: CGFloat { small ? 12.5 : 14 }    // hauteur du logo, recadré sur 88 × 78 dans son cadre de 110 × 100
    private var size: CGFloat { small ? 11.5 : 12.5 }  // corps du nom
    private var lead: CGFloat { small ? 5 : 6 }
    private var trail: CGFloat { small ? 7 : 8 }
    private var markWidth: CGFloat { mark * 88 / 78 }
    private var width: CGFloat { lead + markWidth + 5 + Self.wordWidth * size / 1000 + trail }

    var body: some View {
        Canvas { context, _ in
            let box = CGRect(x: 0, y: 0, width: width, height: height)
            context.fill(Capsule().path(in: box), with: .color(Brand.badge))
            context.stroke(Capsule().path(in: box.insetBy(dx: 0.25, dy: 0.25)), with: .color(Color.white.opacity(0.22)), style: StrokeStyle(lineWidth: 0.5))
            var logo = context
            logo.translateBy(x: lead, y: (height - mark) / 2)
            logo.scaleBy(x: mark / 78, y: mark / 78)
            logo.translateBy(x: -16, y: -15)
            sillageMark(&logo, ink: Brand.heroInk, sun: Brand.yellow, rain: Brand.heroInk)
            var word = context
            word.translateBy(x: lead + markWidth + 5, y: height / 2 - 0.352 * size) // capitales centrées dans la pastille
            word.scaleBy(x: size / 1000, y: size / 1000)
            word.fill(draw(Self.word), with: .color(Brand.heroInk))
        }
        .frame(width: width, height: height)
        .accessibilityLabel("Sillage")
    }

    // « Sillage » en Archivo 800, approche de -0,02 cadratin comme dans la maquette : contours des lettres en unités de la police
    // (1000 par cadratin), origine en haut des capitales, ligne de base à 686.
    private static let wordWidth: CGFloat = 3288
    private static let word = [
        "M 360 698 Q 295 698 238 686 Q 181 675 138 649 Q 94 623 69 580 Q 44 538 44 476 Q 44 472 44 467 Q 44 462 45 459 L 218 459 Q 218 462 218 466 Q 217 471 217 474 Q 217 506 234 526 Q 250 545 280 554 Q 310 562 350 562 Q 372 562 391 560 Q 410 558 425 553 Q 440 548 452 540 Q 463 533 468 522 Q 474 512 474 498 Q 474 475 456 460 Q 439 445 410 435 Q 380 425 343 416 Q 306 407 266 397 Q 226 387 189 372 Q 152 357 122 334 Q 93 311 76 276 Q 58 242 58 193 Q 58 139 81 100 Q 104 60 144 35 Q 185 10 238 -2 Q 291 -13 351 -13 Q 410 -13 462 -1 Q 513 11 553 36 Q 593 62 616 100 Q 638 139 639 193 L 639 205 L 467 205 L 467 198 Q 467 175 454 158 Q 442 140 417 130 Q 392 119 355 119 Q 318 119 292 126 Q 267 133 254 146 Q 240 159 240 177 Q 240 199 258 213 Q 275 227 305 237 Q 335 247 372 256 Q 409 264 448 274 Q 488 283 525 298 Q 562 312 592 334 Q 622 357 640 390 Q 657 423 657 470 Q 657 552 618 602 Q 580 652 512 675 Q 445 698 360 698 Z",
        "M 739 88 L 739 -38 L 903 -38 L 903 88 Z M 739 686 L 739 159 L 903 159 L 903 686 Z",
        "M 1007 686 L 1007 -38 L 1171 -38 L 1171 686 Z",
        "M 1275 686 L 1275 -38 L 1439 -38 L 1439 686 Z",
        "M 1690 698 Q 1657 698 1626 692 Q 1594 685 1568 668 Q 1543 652 1528 623 Q 1513 594 1513 550 Q 1513 493 1537 457 Q 1561 421 1606 400 Q 1652 380 1716 372 Q 1781 364 1861 364 L 1861 331 Q 1861 308 1852 292 Q 1843 277 1826 268 Q 1808 260 1779 260 Q 1753 260 1734 266 Q 1714 272 1704 284 Q 1694 295 1694 311 L 1694 320 L 1534 320 Q 1533 315 1533 312 Q 1533 308 1533 302 Q 1533 255 1562 220 Q 1592 185 1647 166 Q 1702 147 1780 147 Q 1853 147 1908 165 Q 1962 183 1994 220 Q 2025 257 2025 317 L 2025 542 Q 2025 559 2034 569 Q 2044 579 2058 579 L 2092 579 L 2092 680 Q 2081 685 2058 692 Q 2034 698 2001 698 Q 1967 698 1942 690 Q 1916 681 1900 666 Q 1883 650 1877 629 L 1870 629 Q 1851 649 1826 665 Q 1800 681 1766 690 Q 1733 698 1690 698 Z M 1751 585 Q 1775 585 1795 578 Q 1815 571 1830 558 Q 1844 546 1852 528 Q 1861 510 1861 489 L 1861 454 Q 1804 454 1763 462 Q 1722 470 1700 487 Q 1678 504 1678 530 Q 1678 549 1688 562 Q 1697 574 1713 580 Q 1729 585 1751 585 Z",
        "M 2224 883 Q 2189 883 2158 868 Q 2127 852 2108 824 Q 2090 795 2090 757 Q 2090 715 2116 686 Q 2141 658 2173 644 Q 2150 629 2136 606 Q 2121 584 2121 556 Q 2121 517 2150 490 Q 2179 463 2218 454 Q 2182 431 2160 397 Q 2137 363 2137 321 Q 2137 260 2170 222 Q 2202 184 2259 166 Q 2316 147 2389 147 Q 2418 147 2442 150 Q 2465 152 2484 157 Q 2524 133 2539 107 Q 2554 81 2555 65 L 2698 65 Q 2698 105 2684 132 Q 2670 160 2644 177 Q 2618 194 2582 203 Q 2609 225 2624 256 Q 2639 286 2639 321 Q 2639 378 2610 416 Q 2582 455 2532 475 Q 2482 495 2417 495 L 2339 495 Q 2311 495 2298 504 Q 2284 512 2284 526 Q 2284 539 2296 548 Q 2308 558 2337 558 L 2540 558 Q 2617 558 2658 602 Q 2699 645 2699 712 Q 2699 763 2671 802 Q 2643 840 2596 862 Q 2550 883 2493 883 Z M 2303 783 L 2476 783 Q 2493 783 2506 776 Q 2519 770 2526 758 Q 2534 747 2534 732 Q 2534 707 2518 694 Q 2502 681 2479 681 L 2303 681 Q 2280 681 2264 694 Q 2249 708 2249 731 Q 2249 754 2264 768 Q 2280 783 2303 783 Z M 2388 399 Q 2431 399 2454 379 Q 2478 359 2478 321 Q 2478 282 2454 262 Q 2431 243 2388 243 Q 2347 243 2323 262 Q 2299 282 2299 321 Q 2299 346 2309 364 Q 2319 381 2339 390 Q 2359 399 2388 399 Z",
        "M 3009 698 Q 2919 698 2856 668 Q 2793 639 2760 578 Q 2726 517 2726 422 Q 2726 329 2759 268 Q 2792 207 2854 177 Q 2916 147 3003 147 Q 3089 147 3148 176 Q 3208 205 3239 265 Q 3270 325 3270 420 L 3270 455 L 2892 455 Q 2892 497 2904 526 Q 2916 555 2941 570 Q 2966 585 3008 585 Q 3033 585 3052 579 Q 3071 573 3084 562 Q 3097 550 3104 534 Q 3111 518 3111 498 L 3270 498 Q 3270 546 3252 584 Q 3235 621 3201 646 Q 3167 672 3118 685 Q 3070 698 3009 698 Z M 2893 364 L 3103 364 Q 3103 338 3096 318 Q 3090 299 3078 286 Q 3065 273 3048 266 Q 3030 260 3007 260 Q 2971 260 2947 272 Q 2923 284 2910 307 Q 2897 330 2893 364 Z"
    ].joined(separator: " ")
}
