import UIKit
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    var window: UIWindow?
    private let tela = TelaPrincipal()

    func application(_ application: UIApplication, didFinishLaunchingWithOptions opcoes: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        let janela = UIWindow(frame: UIScreen.main.bounds)
        janela.rootViewController = tela
        janela.makeKeyAndVisible()
        window = janela
        return true
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
    }

    // O código do aparelho chega da Apple e vai para a página, que o guarda no servidor na conta de quem entrou.
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        Avisos.unico.chegou(codigo: token.map { String(format: "%02x", $0) }.joined())
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Avisos.unico.chegou(codigo: nil)
    }

    // Com o app aberto a própria tela já avisa (som e contador): não repete a faixa.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler fim: @escaping (UNNotificationPresentationOptions) -> Void) {
        fim([])
    }

    // Tocou no aviso: abre a conversa.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive resposta: UNNotificationResponse,
                                withCompletionHandler fim: @escaping () -> Void) {
        let dados = resposta.notification.request.content.userInfo
        tela.abrir(conversa: dados["conversaId"] as? String, vista: dados["vista"] as? String)
        fim()
    }
}
