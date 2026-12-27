import UIKit
import UserNotifications

/// Permissão de notificações e código do aparelho (APNs).
final class Avisos {
    static let unico = Avisos()
    private var esperando: [(String?) -> Void] = []

    func chegou(codigo: String?) {
        DispatchQueue.main.async {
            let lista = self.esperando
            self.esperando = []
            lista.forEach { $0(codigo) }
        }
    }

    /// `pedir`: mostra a pergunta do iPhone se a pessoa ainda não respondeu.
    func situacao(pedir: Bool, fim: @escaping ([String: Any]) -> Void) {
        let centro = UNUserNotificationCenter.current()
        centro.getNotificationSettings { s in
            switch s.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                self.registrar(fim)
            case .notDetermined where pedir:
                centro.requestAuthorization(options: [.alert, .sound, .badge]) { deixou, _ in
                    if deixou { self.registrar(fim) } else { DispatchQueue.main.async { fim(["permissao": "denied"]) } }
                }
            case .notDetermined:
                DispatchQueue.main.async { fim(["permissao": "default"]) }
            default:
                DispatchQueue.main.async { fim(["permissao": "denied"]) }
            }
        }
    }

    private func registrar(_ fim: @escaping ([String: Any]) -> Void) {
        DispatchQueue.main.async {
            var respondeu = false
            let responder: (String?) -> Void = { codigo in
                guard !respondeu else { return }
                respondeu = true
                var r: [String: Any] = ["permissao": "granted"]
                if let codigo { r["codigo"] = codigo }
                #if DEBUG
                r["teste"] = true
                #endif
                fim(r)
            }
            self.esperando.append(responder)
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) { responder(nil) }
            UIApplication.shared.registerForRemoteNotifications()
        }
    }
}
