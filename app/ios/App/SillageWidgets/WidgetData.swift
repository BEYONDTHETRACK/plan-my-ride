import Foundation
import Security
import WidgetKit

// Données des widgets « Prochaine sortie » et « Commute » : réponse de la fonction Supabase `widget` (textes déjà prêts).
// La clé du téléphone est rangée par l'app dans le trousseau partagé (SillageWidgetPlugin, SceneDelegate.swift).
struct Weather: Decodable {
    let lvl: Int
    let txt: String
    let short: String
    let temp: String
    let rain: String
    let wind: String
    let windKind: String
    let sky: String

    var skySymbol: String { skyIcon(sky) }
}

struct RideInfo: Decodable {
    let name: String
    let when: String
    let whenShort: String
    let url: String
    let note: String?
    let wx: Weather?
    var whenMid: String? = nil
    var shape: RideShape? = nil
}

// Dessin de la trace, sans la position réelle : x, y à la suite dans un cadre w × h ; k = vent sur chaque morceau
// (h = de face, t = dans le dos, s = de côté ou inconnu).
struct RideShape: Decodable {
    let w: Double
    let h: Double
    let p: [Double]
    let k: String
}

struct RidePayload: Decodable {
    let at: Double
    let next: Double
    let ride: RideInfo?
    var rides: [RideInfo]? = nil

    // les trois prochaines ; une réponse gardée d'avant n'en a qu'une
    var list: [RideInfo] { rides ?? (ride.map { [$0] } ?? []) }
}

struct CommuteLeg: Decodable {
    let label: String
    let past: Bool
    let wx: Weather?
}

struct CommuteInfo: Decodable {
    let title: String
    let day: String
    let go: CommuteLeg
    let back: CommuteLeg
    let url: String
}

struct CommutePayload: Decodable {
    let at: Double
    let next: Double
    let commute: CommuteInfo?
}

// « Prévisions » : meilleur jour pour rouler et ciel des prochains jours, au lieu choisi dans la page Prévisions.
struct ForecastDay: Decodable {
    let label: String
    let sky: String
    let best: Bool
}

struct ForecastBest: Decodable {
    let day: String
    let slot: String
    let short: String
    let txt: String
    let temp: String
    let wind: String
    let sky: String
}

struct ForecastPayload: Decodable {
    let at: Double
    let next: Double
    let place: String
    let head: String
    let best: ForecastBest?
    let note: String?
    let days: [ForecastDay]
}

// Lieu choisi dans l'app, rangé comme la clé dans le trousseau partagé ; envoyé au service à chaque demande, sans y être enregistré.
struct WidgetPlace: Codable, Equatable {
    let name: String
    let lat: Double
    let lon: Double
    let lang: String
    let mi: Bool
    let f: Bool

    static func read() -> WidgetPlace? {
        guard let text = WidgetToken.read(account: "place"), let data = text.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(WidgetPlace.self, from: data)
    }
}

func skyIcon(_ sky: String) -> String {
    switch sky {
    case "sun": return "sun.max.fill"
    case "part": return "cloud.sun.fill"
    case "storm": return "cloud.bolt.rain.fill"
    case "moon": return "moon.stars.fill"
    case "rain": return "cloud.rain.fill"
    case "snow": return "cloud.snow.fill"
    default: return "cloud.fill"
    }
}

enum WidgetState<Payload> {
    case ready(Payload, stale: Bool)
    case signedOut
    case offline
}

enum WidgetAPI {
    private static let endpoint = URL(string: "https://bsypkdsnhiepvcnhmfsm.supabase.co/functions/v1/widget")!

    // Prochaine demande à iOS : celle conseillée par le serveur, ou dans 30 min si la météo n'a pas pu être lue.
    static func load<Payload: Decodable>(_ type: Payload.Type, kind: String, extra: [String: Any] = [:]) async -> WidgetState<Payload> {
        guard let token = WidgetToken.read() else {
            removeCache(kind)
            return .signedOut
        }
        var request = URLRequest(url: endpoint, timeoutInterval: 25)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(token, forHTTPHeaderField: "x-widget-token")
        request.httpBody = try? JSONSerialization.data(withJSONObject: extra.merging(["action": "data", "kind": kind]) { $1 })
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if status == 401 {
                removeCache(kind)
                return .signedOut
            }
            if status == 200 {
                let payload = try JSONDecoder().decode(Payload.self, from: data)
                if let file = cacheFile(kind) { try? data.write(to: file, options: .atomic) }
                return .ready(payload, stale: false)
            }
        } catch {
            // hors réseau ou réponse illisible : dernière réponse gardée, ci-dessous
        }
        if let file = cacheFile(kind), let data = try? Data(contentsOf: file),
           let payload = try? JSONDecoder().decode(Payload.self, from: data) {
            return .ready(payload, stale: true)
        }
        return .offline
    }

    // Dernière réponse gardée, sans appel réseau : passer d'une sortie à l'autre reste immédiat.
    static func cached<Payload: Decodable>(_ type: Payload.Type, kind: String) -> Payload? {
        guard WidgetToken.read() != nil, let file = cacheFile(kind), let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Payload.self, from: data)
    }

    private static func cacheFile(_ kind: String) -> URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("widget-\(kind).json")
    }

    private static func removeCache(_ kind: String) {
        if let file = cacheFile(kind) { try? FileManager.default.removeItem(at: file) }
    }
}

enum WidgetToken {
    static func read(account: String = "token") -> String? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "SillageKeychainGroup") as? String else { return nil }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "cc.sillage.app.widget",
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: group,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
}

// « Météo de 07:10 » quand la dernière mise à jour a échoué.
func staleText(_ at: Double) -> String {
    let time = Date(timeIntervalSince1970: at).formatted(date: .omitted, time: .shortened)
    return tr("Météo de \(time)", "Weather from \(time)")
}

func nextDate(_ seconds: Double, stale: Bool) -> Date {
    Date().addingTimeInterval(stale ? 1800 : max(900, seconds))
}
