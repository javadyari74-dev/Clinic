package ir.bridge.phone

import android.util.Log
import java.net.InetAddress
import javax.jmdns.JmDNS
import javax.jmdns.ServiceInfo

/**
 * Answers "phonebridge.local" on every local network of this phone (hotspot, Wi-Fi) using
 * multicast DNS (Bonjour), which iPhones resolve natively without any internet or DNS server.
 * This gives the iPhone one fixed address even though Android picks a new hotspot IP each time.
 */
class Mdns(private val port: Int) {
    private val instances = HashMap<String, JmDNS>()

    @Synchronized
    fun update(ips: List<String>, onlyPrivate: Boolean = true) {
        // Only local networks (hotspot / Wi-Fi), never the mobile-data interface.
        val wanted = ips.filter { (!onlyPrivate || Net.isPrivate(it)) && !it.startsWith("127.") }.toSet()
        (instances.keys - wanted).toList().forEach { ip -> closeOne(ip) }
        for (ip in wanted - instances.keys) {
            try {
                val dns = JmDNS.create(InetAddress.getByName(ip), HOST)
                dns.registerService(ServiceInfo.create("_https._tcp.local.", "PhoneBridge", port, "path=/"))
                instances[ip] = dns
                Log.i(TAG, "mDNS $HOST.local -> $ip (as ${dns.hostName})")
            } catch (e: Exception) {
                Log.w(TAG, "mDNS on $ip failed", e)
            }
        }
    }

    @Synchronized
    fun close() { instances.keys.toList().forEach { closeOne(it) } }

    private fun closeOne(ip: String) {
        instances.remove(ip)?.let { d -> Thread { try { d.unregisterAllServices(); d.close() } catch (_: Exception) { } }.start() }
    }

    companion object {
        private const val TAG = "Mdns"
        const val HOST = "phonebridge"
        const val FQDN = "$HOST.local"
    }
}
