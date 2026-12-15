import UIKit
import Capacitor
import WebKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = LimoBridgeViewController()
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

// Opens the live site and adds the app layer (public/app-layer.js) to every page:
// bottom tab bar icons, Face ID sign-in and app lock, haptics, share sheet,
// driver GPS that keeps going in the background, and App settings. It also adds
// the iPhone's own pull-to-refresh and swipe-back gesture.
class LimoBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        guard let web = webView else { return }
        if let url = Bundle.main.url(forResource: "app-layer", withExtension: "js", subdirectory: "public"),
           let js = try? String(contentsOf: url, encoding: .utf8) {
            let script = WKUserScript(source: js, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
            web.configuration.userContentController.addUserScript(script)
        }
        // Swipe from the left edge to go back a screen.
        web.allowsBackForwardNavigationGestures = true
        // Pull down at the top of a screen to refresh it.
        let refresh = UIRefreshControl()
        refresh.addTarget(self, action: #selector(pulledToRefresh(_:)), for: .valueChanged)
        web.scrollView.refreshControl = refresh
        web.scrollView.bounces = true
    }

    @objc private func pulledToRefresh(_ control: UIRefreshControl) {
        webView?.evaluateJavaScript("window.LRApp ? window.LRApp.pullRefresh() : (location.reload(), true)") { _, _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { control.endRefreshing() }
        }
    }
}
