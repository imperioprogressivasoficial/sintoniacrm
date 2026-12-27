import UIKit
import WebKit

/// A Sintonia em tela cheia, com o que só o aplicativo faz: avisos da Apple, baixar e compartilhar arquivos,
/// câmera e microfone, e a tela "sem internet".
final class TelaPrincipal: UIViewController {
    static let dominio = "sintonia.n8nimperio.tech"
    static let inicio = URL(string: "https://\(dominio)/app")!

    private var web: WKWebView!
    private let semInternet = UIStackView()
    private var baixados: [ObjectIdentifier: URL] = [:]
    private var carregou = false

    override var preferredStatusBarStyle: UIStatusBarStyle { .default }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "Fundo")
        let c = WKWebViewConfiguration()
        c.applicationNameForUserAgent = "SintoniaApp/1.0"
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        c.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "sintonia")
        web = WKWebView(frame: .zero, configuration: c)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.allowsLinkPreview = false
        encaixar(web)
        montarSemInternet()
        web.load(URLRequest(url: Self.inicio))
    }

    private func encaixar(_ v: UIView) {
        v.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(v)
        NSLayoutConstraint.activate([
            v.topAnchor.constraint(equalTo: view.topAnchor), v.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            v.leadingAnchor.constraint(equalTo: view.leadingAnchor), v.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
    }

    private func montarSemInternet() {
        let logo = UIImageView(image: UIImage(named: "Simbolo"))
        logo.contentMode = .scaleAspectFit
        logo.heightAnchor.constraint(equalToConstant: 96).isActive = true
        let texto = UILabel()
        texto.text = "Sem conexão com a Sintonia.\nConfira a internet e tente de novo."
        texto.numberOfLines = 0
        texto.textAlignment = .center
        texto.font = .preferredFont(forTextStyle: .body)
        texto.adjustsFontForContentSizeCategory = true
        var b = UIButton.Configuration.filled()
        b.title = "Tentar de novo"
        b.cornerStyle = .capsule
        b.baseBackgroundColor = UIColor(red: 0.063, green: 0.431, blue: 0.745, alpha: 1)
        b.contentInsets = .init(top: 14, leading: 28, bottom: 14, trailing: 28)
        let botao = UIButton(configuration: b, primaryAction: UIAction { [weak self] _ in self?.tentarDeNovo() })
        semInternet.axis = .vertical
        semInternet.alignment = .center
        semInternet.spacing = 20
        [logo, texto, botao].forEach(semInternet.addArrangedSubview)
        semInternet.isHidden = true
        semInternet.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(semInternet)
        NSLayoutConstraint.activate([
            semInternet.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            semInternet.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 32),
            semInternet.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -32),
        ])
    }

    private func tentarDeNovo() {
        semInternet.isHidden = true
        web.isHidden = false
        web.load(URLRequest(url: web.url ?? Self.inicio))
    }

    private func mostrarSemInternet(_ erro: Error) {
        let e = erro as NSError
        // Cancelada (outra página abriu no lugar) ou virou download: não é falta de internet.
        if e.code == NSURLErrorCancelled || (e.domain == "WebKitErrorDomain" && e.code == 102) { return }
        web.isHidden = true
        semInternet.isHidden = false
    }

    /// Veio do toque num aviso: abre a conversa (ou a tela) dentro da página.
    func abrir(conversa: String?, vista: String?) {
        var partes = URLComponents()
        if let conversa { partes.queryItems = [.init(name: "conversa", value: conversa)] }
        else if let vista { partes.queryItems = [.init(name: "vista", value: vista)] }
        guard let trecho = partes.percentEncodedQuery else { return }
        loadViewIfNeeded()
        if carregou, web.url?.path.hasPrefix("/app") == true,
           let d = try? JSONEncoder().encode(trecho), let js = String(data: d, encoding: .utf8) {
            web.evaluateJavaScript("location.hash = \(js)")
        } else {
            web.load(URLRequest(url: URL(string: "\(Self.inicio.absoluteString)#\(trecho)") ?? Self.inicio))
        }
    }

    private func nossa(_ url: URL?) -> Bool { url?.scheme == "https" && url?.host == Self.dominio }

    private func perguntar(_ texto: String, cancelar: Bool, campo: String? = nil, fim: @escaping (Bool, String?) -> Void) {
        let a = UIAlertController(title: nil, message: texto, preferredStyle: .alert)
        if let campo { a.addTextField { $0.text = campo } }
        if cancelar { a.addAction(UIAlertAction(title: "Cancelar", style: .cancel) { _ in fim(false, nil) }) }
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in fim(true, a.textFields?.first?.text) })
        guard presentedViewController == nil else { fim(false, nil); return }
        present(a, animated: true)
    }
}

// MARK: - Conversa com a página

extension TelaPrincipal: WKScriptMessageHandlerWithReply {
    func userContentController(_ controle: WKUserContentController, didReceive m: WKScriptMessage,
                               replyHandler responder: @escaping (Any?, String?) -> Void) {
        guard m.frameInfo.isMainFrame, m.frameInfo.securityOrigin.host == Self.dominio,
              let corpo = m.body as? [String: Any], corpo["acao"] as? String == "avisos" else {
            responder(nil, "Pedido não aceito")
            return
        }
        Avisos.unico.situacao(pedir: corpo["pedir"] as? Bool ?? false) { responder($0, nil) }
    }
}

// MARK: - Navegação

extension TelaPrincipal: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor acao: WKNavigationAction, decisionHandler decidir: @escaping (WKNavigationActionPolicy) -> Void) {
        if acao.shouldPerformDownload { return decidir(.download) }
        guard let url = acao.request.url, acao.targetFrame?.isMainFrame ?? true else { return decidir(.allow) }
        if nossa(url) {
            // A página de vendas (com preços) não existe dentro do aplicativo.
            if url.path.isEmpty || url.path == "/" {
                decidir(.cancel)
                webView.load(URLRequest(url: Self.inicio))
                return
            }
            return decidir(.allow)
        }
        if url.scheme == "about" || url.scheme == "blob" { return decidir(.allow) }
        decidir(.cancel)
        UIApplication.shared.open(url)
    }

    func webView(_ webView: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler decidir: @escaping (WKNavigationResponsePolicy) -> Void) {
        let anexo = (r.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") ?? false
        decidir(r.isForMainFrame && (anexo || !r.canShowMIMEType) ? .download : .allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        carregou = true
        semInternet.isHidden = true
        web.isHidden = false
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError erro: Error) { mostrarSemInternet(erro) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError erro: Error) { mostrarSemInternet(erro) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
}

// MARK: - Janelas, perguntas, câmera e microfone

extension TelaPrincipal: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith c: WKWebViewConfiguration, for acao: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = acao.request.url else { return nil }
        if nossa(url) { webView.load(acao.request) } else { UIApplication.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage texto: String, initiatedByFrame frame: WKFrameInfo, completionHandler fim: @escaping () -> Void) {
        perguntar(texto, cancelar: false) { _, _ in fim() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage texto: String, initiatedByFrame frame: WKFrameInfo, completionHandler fim: @escaping (Bool) -> Void) {
        perguntar(texto, cancelar: true) { sim, _ in fim(sim) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt texto: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler fim: @escaping (String?) -> Void) {
        perguntar(texto, cancelar: true, campo: defaultText ?? "") { sim, valor in fim(sim ? valor : nil) }
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origem: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler decidir: @escaping (WKPermissionDecision) -> Void) {
        decidir(origem.host == Self.dominio ? .grant : .deny) // o iPhone ainda faz a pergunta dele na primeira vez
    }
}

// MARK: - Arquivos: baixa e abre "Compartilhar" (salvar, WhatsApp, e-mail...)

extension TelaPrincipal: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename nome: String, completionHandler fim: @escaping (URL?) -> Void) {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: true)
        let destino = pasta.appendingPathComponent(nome)
        baixados[ObjectIdentifier(download)] = destino
        fim(destino)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let arquivo = baixados.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let folha = UIActivityViewController(activityItems: [arquivo], applicationActivities: nil)
        folha.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: arquivo.deletingLastPathComponent()) }
        folha.popoverPresentationController?.sourceView = view
        present(folha, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        baixados.removeValue(forKey: ObjectIdentifier(download))
        perguntar("Não foi possível baixar o arquivo. Tente de novo.", cancelar: false) { _, _ in }
    }
}
