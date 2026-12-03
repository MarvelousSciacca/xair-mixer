import Foundation
import UIKit
import Capacitor
import Darwin
import AVFoundation
import CoreMIDI
import Security

/// UDP per l'app iOS: stessa interfaccia del plugin Android (UdpPlugin.java).
/// Un solo socket su porta casuale; i pacchetti ricevuti arrivano al JavaScript come evento
/// "packet" { host, data (base64) }. La codifica OSC resta in JavaScript (public/js/osc.js).
/// Nota: su iOS il broadcast richiede un permesso speciale di Apple; per trovare il mixer
/// il JavaScript usa anche `interfaces` e interroga gli indirizzi della rete uno per uno.
@objc(UdpPlugin)
public class UdpPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "UdpPlugin"
    public let jsName = "XAirUdp"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "broadcastAddresses", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "interfaces", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keepAwake", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "speak", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "screenReader", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "midiStart", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "haptic", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deviceKey", returnType: CAPPluginReturnPromise),
    ]

    private var fd: Int32 = -1
    private let lock = NSLock()
    private let sendQueue = DispatchQueue(label: "xair-udp-send")

    @objc func open(_ call: CAPPluginCall) {
        guard ensureOpen() else {
            call.reject("Socket UDP non disponibile")
            return
        }
        call.resolve()
    }

    @objc func send(_ call: CAPPluginCall) {
        guard let host = call.getString("host"),
              let b64 = call.getString("data"),
              let bytes = Data(base64Encoded: b64) else {
            call.reject("host e data sono obbligatori")
            return
        }
        let port = call.getInt("port") ?? UdpPlugin.mixerPort
        guard UdpPlugin.allowedTarget(host, port) else {
            call.reject("Indirizzo non ammesso: solo la porta del mixer sulla rete locale")
            return
        }
        guard ensureOpen() else {
            call.reject("Socket UDP non disponibile")
            return
        }
        let s = fd
        // un solo thread di invio mantiene l'ordine dei pacchetti
        sendQueue.async {
            var addr = sockaddr_in()
            addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
            addr.sin_family = sa_family_t(AF_INET)
            addr.sin_port = UInt16(port).bigEndian
            guard inet_pton(AF_INET, host, &addr.sin_addr) == 1 else { return }
            bytes.withUnsafeBytes { raw in
                withUnsafePointer(to: &addr) { ptr in
                    ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                        // UDP è "best effort": gli errori di rete si ignorano, come nel ponte Node
                        _ = sendto(s, raw.baseAddress, bytes.count, 0, sa, socklen_t(MemoryLayout<sockaddr_in>.size))
                    }
                }
            }
        }
        call.resolve()
    }

    static let mixerPort = 10024

    /// Solo indirizzi IPv4 della rete locale (broadcast compresi) e solo la porta OSC del mixer:
    /// l'app non può essere usata per mandare pacchetti verso Internet.
    static func allowedTarget(_ host: String, _ port: Int) -> Bool {
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard port == mixerPort, parts.count == 4 else { return false }
        let b = parts.compactMap { $0.count <= 3 && $0.allSatisfy(\.isNumber) ? Int($0) : nil }
        guard b.count == 4, b.allSatisfy({ $0 <= 255 }) else { return false }
        if host == "255.255.255.255" { return true }
        return b[0] == 10 || b[0] == 127 || (b[0] == 172 && (16...31).contains(b[1])) || (b[0] == 192 && b[1] == 168)
            || (b[0] == 169 && b[1] == 254) || (b[0] == 100 && (64...127).contains(b[1]))
    }

    @objc func broadcastAddresses(_ call: CAPPluginCall) {
        var out = ["255.255.255.255"]
        for item in ipv4Interfaces() {
            if let b = item["broadcast"], !out.contains(b) { out.append(b) }
        }
        call.resolve(["addresses": out])
    }

    /// Reti IPv4 attive: nome (en0 = Wi-Fi), indirizzo, maschera.
    @objc func interfaces(_ call: CAPPluginCall) {
        call.resolve(["interfaces": ipv4Interfaces()])
    }

    @objc func close(_ call: CAPPluginCall) {
        closeSocket()
        call.resolve()
    }

    /// Schermo sempre acceso mentre si è collegati al mixer (on: true/false).
    @objc func keepAwake(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? true
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = on
            call.resolve()
        }
    }

    private let synth = AVSpeechSynthesizer()

    /// Guida vocale: dice un testo con la voce del sistema (text vuoto: smette di parlare).
    @objc func speak(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        let lang = call.getString("lang") ?? "it-IT"
        let flush = call.getBool("flush") ?? true
        DispatchQueue.main.async {
            if flush || text.isEmpty { self.synth.stopSpeaking(at: .immediate) }
            if !text.isEmpty {
                let u = AVSpeechUtterance(string: text)
                u.voice = AVSpeechSynthesisVoice(language: lang)
                u.rate = AVSpeechUtteranceDefaultSpeechRate * 1.1
                self.synth.speak(u)
            }
            call.resolve()
        }
    }

    /// VoiceOver è acceso?
    @objc func screenReader(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["on": UIAccessibility.isVoiceOverRunning])
        }
    }

    // MARK: - vibrazione

    // Lo stesso scatto della rotella della sveglia (UISelectionFeedbackGenerator), e un colpo più
    // deciso sui punti di riferimento (0 dB, centro del pan).
    private lazy var selectionFeedback = UISelectionFeedbackGenerator()
    private lazy var impactFeedback = UIImpactFeedbackGenerator(style: .medium)

    @objc func haptic(_ call: CAPPluginCall) {
        let strong = call.getBool("strong") ?? false
        DispatchQueue.main.async {
            if strong {
                self.impactFeedback.impactOccurred()
                self.impactFeedback.prepare()
            } else {
                self.selectionFeedback.selectionChanged()
                self.selectionFeedback.prepare()
            }
            call.resolve()
        }
    }

    // MARK: - Identità del dispositivo (licenza)

    // Un codice casuale salvato nel Portachiavi: resta anche disinstallando e reinstallando l'app (così la
    // prova non ricomincia) e, con "ThisDeviceOnly", non passa a un altro iPhone con i backup.
    // Il JavaScript ne usa solo un'impronta (license.js).
    private let keyService = "it.airdesk.device"
    private let keyAccount = "device-key"

    private func readDeviceKey() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keyService,
            kSecAttrAccount as String: keyAccount,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    @objc func deviceKey(_ call: CAPPluginCall) {
        if let id = readDeviceKey() {
            call.resolve(["id": id])
            return
        }
        let id = UUID().uuidString
        let add: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keyService,
            kSecAttrAccount as String: keyAccount,
            kSecValueData as String: Data(id.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemAdd(add as CFDictionary, nil)
        if status == errSecSuccess {
            call.resolve(["id": id])
        } else if let saved = readDeviceKey() {
            call.resolve(["id": saved]) // salvato nel frattempo da un'altra chiamata
        } else {
            call.reject("Portachiavi non disponibile (\(status))")
        }
    }

    // MARK: - MIDI

    // Controller USB (con l'adattatore della fotocamera o USB-C) e Bluetooth già associati: ogni
    // sorgente CoreMIDI viene collegata a una porta d'ingresso; i byte arrivano al JavaScript come
    // evento "midi" { id, data: [byte…] }, l'elenco come "midiInputs" { inputs: [{ id, name }] }.
    private var midiClient = MIDIClientRef()
    private var midiPort = MIDIPortRef()

    @objc func midiStart(_ call: CAPPluginCall) {
        if midiClient == 0 {
            var client = MIDIClientRef()
            let st = MIDIClientCreateWithBlock("AirDesk" as CFString, &client) { [weak self] note in
                if note.pointee.messageID == .msgSetupChanged {
                    DispatchQueue.main.async { self?.midiConnectAll() }
                }
            }
            guard st == noErr else {
                call.reject("MIDI non disponibile")
                return
            }
            midiClient = client
            var port = MIDIPortRef()
            let st2 = MIDIInputPortCreateWithBlock(client, "AirDesk In" as CFString, &port) { [weak self] list, src in
                let id = Int(bitPattern: src)
                for packet in list.unsafeSequence() {
                    let len = Int(packet.pointee.length)
                    let bytes: [Int] = withUnsafeBytes(of: packet.pointee.data) { raw in
                        raw.prefix(len).map { Int($0) }
                    }
                    self?.notifyListeners("midi", data: ["id": id, "data": bytes])
                }
            }
            guard st2 == noErr else {
                call.reject("MIDI non disponibile")
                return
            }
            midiPort = port
        }
        call.resolve(["inputs": midiConnectAll(notify: false)])
    }

    /// Collega tutte le sorgenti MIDI (il refCon è l'id della sorgente, letto nella ricezione).
    @discardableResult
    private func midiConnectAll(notify: Bool = true) -> [[String: Any]] {
        var list: [[String: Any]] = []
        for i in 0..<MIDIGetNumberOfSources() {
            let src = MIDIGetSource(i)
            var uid: Int32 = 0
            MIDIObjectGetIntegerProperty(src, kMIDIPropertyUniqueID, &uid)
            var name: Unmanaged<CFString>?
            MIDIObjectGetStringProperty(src, kMIDIPropertyDisplayName, &name)
            MIDIPortDisconnectSource(midiPort, src)
            MIDIPortConnectSource(midiPort, src, UnsafeMutableRawPointer(bitPattern: Int(uid)))
            list.append(["id": Int(uid), "name": name.map { $0.takeRetainedValue() as String } ?? "MIDI"])
        }
        if notify { notifyListeners("midiInputs", data: ["inputs": list]) }
        return list
    }

    deinit {
        closeSocket()
    }

    // MARK: - socket

    private func ensureOpen() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if fd >= 0 { return true }
        let s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        if s < 0 { return false }
        var yes: Int32 = 1
        setsockopt(s, SOL_SOCKET, SO_BROADCAST, &yes, socklen_t(MemoryLayout<Int32>.size))
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = 0
        addr.sin_addr.s_addr = INADDR_ANY
        let bound = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                bind(s, sa, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        if bound != 0 {
            Darwin.close(s)
            return false
        }
        fd = s
        let receiver = Thread { [weak self] in self?.receiveLoop(s) }
        receiver.name = "xair-udp"
        receiver.start()
        return true
    }

    private func receiveLoop(_ s: Int32) {
        var buf = [UInt8](repeating: 0, count: 65535)
        while true {
            var from = sockaddr_in()
            var len = socklen_t(MemoryLayout<sockaddr_in>.size)
            let n = withUnsafeMutablePointer(to: &from) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                    recvfrom(s, &buf, buf.count, 0, sa, &len)
                }
            }
            if n < 0 {
                if errno == EINTR { continue }
                break // socket chiuso
            }
            var ip = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            var a = from.sin_addr
            inet_ntop(AF_INET, &a, &ip, socklen_t(INET_ADDRSTRLEN))
            let data = Data(buf[0..<n]).base64EncodedString()
            notifyListeners("packet", data: ["host": String(cString: ip), "data": data])
        }
    }

    private func closeSocket() {
        lock.lock()
        defer { lock.unlock() }
        if fd >= 0 {
            Darwin.close(fd)
            fd = -1
        }
    }

    // MARK: - reti

    private func ipString(_ sa: UnsafeMutablePointer<sockaddr>?) -> String? {
        guard let sa = sa else { return nil }
        return sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { sin in
            var addr = sin.pointee.sin_addr
            var buf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            return inet_ntop(AF_INET, &addr, &buf, socklen_t(INET_ADDRSTRLEN)) != nil ? String(cString: buf) : nil
        }
    }

    private func ipv4Interfaces() -> [[String: String]] {
        var out: [[String: String]] = []
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0, let first = list else { return out }
        defer { freeifaddrs(list) }
        for p in sequence(first: first, next: { $0.pointee.ifa_next }) {
            let ifa = p.pointee
            guard let sa = ifa.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET) else { continue }
            let flags = Int32(ifa.ifa_flags)
            if flags & IFF_UP == 0 || flags & IFF_LOOPBACK != 0 { continue }
            var item: [String: String] = ["name": String(cString: ifa.ifa_name)]
            if let ip = ipString(ifa.ifa_addr) { item["ip"] = ip }
            if let mask = ipString(ifa.ifa_netmask) { item["netmask"] = mask }
            if flags & IFF_BROADCAST != 0, let b = ipString(ifa.ifa_dstaddr) { item["broadcast"] = b }
            out.append(item)
        }
        return out
    }
}

/// Controller principale: registra il plugin UDP e tiene lo schermo acceso.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(UdpPlugin())
        UIApplication.shared.isIdleTimerDisabled = true
    }
}
