package ir.bridge.phone

import android.util.Log
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Proxy
import java.net.SocketTimeoutException
import java.net.URL

object Net {
    /** IPv4 addresses of this phone (Wi-Fi, hotspot, mobile data). */
    fun localIpv4(): List<String> = try {
        NetworkInterface.getNetworkInterfaces().toList()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { ni -> ni.inetAddresses.toList().filterIsInstance<Inet4Address>().map { ni.name to it.hostAddress!! } }
            // Wi-Fi and hotspot first: those are the ones the iPhone can reach directly.
            .sortedBy { (name, _) -> if (name.startsWith("wlan") || name.startsWith("ap") || name.startsWith("swlan")) 0 else 1 }
            .map { it.second }
    } catch (e: Exception) { emptyList() }

    /** True for addresses that cannot be reached from the internet (LAN, carrier-grade NAT). */
    fun isPrivate(ip: String): Boolean {
        val p = ip.split('.').mapNotNull { it.toIntOrNull() }
        if (p.size != 4) return true
        return p[0] == 10 || p[0] == 127 || (p[0] == 172 && p[1] in 16..31) || (p[0] == 192 && p[1] == 168) ||
            (p[0] == 100 && p[1] in 64..127) || (p[0] == 169 && p[1] == 254) || p[0] == 0
    }

    fun isLanClient(ip: String?): Boolean = ip != null && (isPrivate(ip.removePrefix("::ffff:")) || ip == "0:0:0:0:0:0:0:1")

    fun httpGet(url: String, timeoutMs: Int = 8000): Pair<Int, String> {
        val c = URL(url).openConnection(Proxy.NO_PROXY) as HttpURLConnection
        c.connectTimeout = timeoutMs; c.readTimeout = timeoutMs
        return try {
            val code = c.responseCode
            val body = (if (code < 400) c.inputStream else c.errorStream)?.bufferedReader()?.readText() ?: ""
            code to body
        } finally { c.disconnect() }
    }
}

/**
 * Minimal UPnP-IGD client: asks the home router to forward a port to this phone,
 * so the iPhone can reach it from outside home without any third-party server.
 */
object Upnp {
    private const val TAG = "Upnp"

    data class Gateway(val controlUrl: String, val serviceType: String, val localIp: String)

    fun discover(): Gateway? {
        val targets = listOf(
            "urn:schemas-upnp-org:device:InternetGatewayDevice:1",
            "urn:schemas-upnp-org:device:InternetGatewayDevice:2",
            "urn:schemas-upnp-org:service:WANIPConnection:1",
            "urn:schemas-upnp-org:service:WANPPPConnection:1",
        )
        val locations = linkedSetOf<String>()
        try {
            DatagramSocket().use { sock ->
                sock.soTimeout = 1500
                val group = InetSocketAddress(InetAddress.getByName("239.255.255.250"), 1900)
                for (st in targets) {
                    val msg = "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: $st\r\n\r\n"
                    val b = msg.toByteArray()
                    sock.send(DatagramPacket(b, b.size, group))
                }
                val buf = ByteArray(2048)
                val deadline = System.currentTimeMillis() + 3500
                while (System.currentTimeMillis() < deadline) {
                    try {
                        val p = DatagramPacket(buf, buf.size)
                        sock.receive(p)
                        val text = String(p.data, 0, p.length)
                        Regex("(?im)^location:\\s*(\\S+)").find(text)?.groupValues?.get(1)?.let { locations += it }
                    } catch (_: SocketTimeoutException) { break }
                }
            }
        } catch (e: Exception) { Log.w(TAG, "SSDP failed", e) }

        for (loc in locations) {
            try {
                val (code, xml) = Net.httpGet(loc)
                if (code != 200) continue
                val base = Regex("<URLBase>\\s*(.*?)\\s*</URLBase>", RegexOption.IGNORE_CASE).find(xml)?.groupValues?.get(1)
                    ?.takeIf { it.isNotBlank() } ?: loc
                val services = Regex("<service>(.*?)</service>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)).findAll(xml)
                for (s in services) {
                    val body = s.groupValues[1]
                    val type = tag(body, "serviceType") ?: continue
                    if (!type.contains("WANIPConnection") && !type.contains("WANPPPConnection")) continue
                    val ctrl = tag(body, "controlURL") ?: continue
                    val url = URL(URL(base), ctrl).toString()
                    val host = URL(url).host
                    val local = DatagramSocket().use { it.connect(InetAddress.getByName(host), 9); it.localAddress.hostAddress!! }
                    return Gateway(url, type, local)
                }
            } catch (e: Exception) { Log.w(TAG, "Bad gateway description at $loc", e) }
        }
        return null
    }

    fun externalIp(gw: Gateway): String? =
        soap(gw, "GetExternalIPAddress", "")?.let { tag(it, "NewExternalIPAddress") }

    fun addPortMapping(gw: Gateway, externalPort: Int, internalPort: Int, leaseSeconds: Int = 3600): Boolean {
        fun args(lease: Int) = """
            <NewRemoteHost></NewRemoteHost>
            <NewExternalPort>$externalPort</NewExternalPort>
            <NewProtocol>TCP</NewProtocol>
            <NewInternalPort>$internalPort</NewInternalPort>
            <NewInternalClient>${gw.localIp}</NewInternalClient>
            <NewEnabled>1</NewEnabled>
            <NewPortMappingDescription>PhoneBridge</NewPortMappingDescription>
            <NewLeaseDuration>$lease</NewLeaseDuration>
        """.trimIndent()
        // Some routers only accept permanent (0) leases.
        return soap(gw, "AddPortMapping", args(leaseSeconds)) != null || soap(gw, "AddPortMapping", args(0)) != null
    }

    fun deletePortMapping(gw: Gateway, externalPort: Int) {
        soap(gw, "DeletePortMapping", "<NewRemoteHost></NewRemoteHost><NewExternalPort>$externalPort</NewExternalPort><NewProtocol>TCP</NewProtocol>")
    }

    private fun soap(gw: Gateway, action: String, args: String): String? {
        val body = """<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
<s:Body><u:$action xmlns:u="${gw.serviceType}">$args</u:$action></s:Body></s:Envelope>"""
        return try {
            val c = URL(gw.controlUrl).openConnection(Proxy.NO_PROXY) as HttpURLConnection
            c.connectTimeout = 5000; c.readTimeout = 5000
            c.requestMethod = "POST"; c.doOutput = true
            c.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"")
            c.setRequestProperty("SOAPAction", "\"${gw.serviceType}#$action\"")
            c.outputStream.use { it.write(body.toByteArray()) }
            val code = c.responseCode
            val text = (if (code < 400) c.inputStream else c.errorStream)?.bufferedReader()?.readText() ?: ""
            c.disconnect()
            if (code == 200) text else { Log.w(TAG, "$action -> $code $text"); null }
        } catch (e: Exception) { Log.w(TAG, "$action failed", e); null }
    }

    private fun tag(xml: String, name: String) =
        Regex("<(?:\\w+:)?$name>\\s*(.*?)\\s*</(?:\\w+:)?$name>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
            .find(xml)?.groupValues?.get(1)
}
