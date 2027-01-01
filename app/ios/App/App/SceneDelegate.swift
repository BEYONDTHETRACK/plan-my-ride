import UIKit
import Capacitor
import AuthenticationServices
import Security
import WidgetKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = SillageViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

// Pont Capacitor avec, en plus, les plugins maison ci-dessous.
class SillageViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(SillageAuthPlugin())
        bridge?.registerPluginInstance(SillageWidgetPlugin())
    }
}

// Liaison du compte Garmin dans la fenêtre de connexion d'iOS (23/12/2026).
// Elle se referme seule quand la page de retour ouvre l'adresse de l'app, sans passer par Safari. Appelée par native.js (sillageAuth).
@objc(SillageAuthPlugin)
class SillageAuthPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    let identifier = "SillageAuthPlugin"
    let jsName = "SillageAuth"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise)
    ]
    private var session: ASWebAuthenticationSession?

    @objc func start(_ call: CAPPluginCall) {
        guard let text = call.getString("url"), let url = URL(string: text), url.scheme == "https",
              let scheme = call.getString("scheme") else {
            call.reject("Adresse invalide", "INVALID")
            return
        }
        DispatchQueue.main.async {
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { [weak self] back, error in
                self?.session = nil
                if let back = back {
                    call.resolve(["url": back.absoluteString])
                } else if let authError = error as? ASWebAuthenticationSessionError, authError.code == .canceledLogin {
                    call.reject("Annulé", "CANCELED")
                } else {
                    call.reject(error?.localizedDescription ?? "Échec", "FAILED")
                }
            }
            session.presentationContextProvider = self
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("La fenêtre de connexion ne s'ouvre pas", "FAILED")
            }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}

// Widgets (23/12/2026) : range la clé des widgets dans le trousseau partagé avec la cible SillageWidgets et leur demande
// de se rafraîchir. Appelée par native.js (window.sillageWidget). Rien d'autre du compte n'est partagé.
@objc(SillageWidgetPlugin)
class SillageWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "SillageWidgetPlugin"
    let jsName = "SillageWidget"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "place", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reload", returnType: CAPPluginReturnPromise)
    ]

    private func item(_ account: String = "token") -> [String: Any]? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "SillageKeychainGroup") as? String else { return nil }
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "cc.sillage.app.widget",
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: group
        ]
    }

    @objc func save(_ call: CAPPluginCall) {
        store(call, text: call.getString("token"), account: "token")
    }

    // Lieu de la page Prévisions (JSON : nom, position, langue, unités), pour le widget « Prévisions » (01/01/2027).
    @objc func place(_ call: CAPPluginCall) {
        store(call, text: call.getString("json"), account: "place")
    }

    private func store(_ call: CAPPluginCall, text: String?, account: String) {
        guard let data = text?.data(using: .utf8), var query = item(account) else {
            call.reject("Clé absente", "INVALID")
            return
        }
        SecItemDelete(query as CFDictionary)
        query[kSecValueData as String] = data
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else {
            call.reject("Trousseau : \(status)", "FAILED")
            return
        }
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }

    @objc func clear(_ call: CAPPluginCall) {
        for account in ["token", "place"] {
            if let query = item(account) { SecItemDelete(query as CFDictionary) }
        }
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }

    @objc func reload(_ call: CAPPluginCall) {
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }
}
