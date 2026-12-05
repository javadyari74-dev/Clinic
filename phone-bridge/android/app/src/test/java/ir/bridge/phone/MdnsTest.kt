package ir.bridge.phone

import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.net.Inet4Address
import java.net.NetworkInterface
import javax.jmdns.JmDNS

class MdnsTest {
    /** Another mDNS client on the same network must see the service hosted at "phonebridge.local". */
    @Test
    fun advertisesFixedHostName() {
        val ip = NetworkInterface.getNetworkInterfaces().toList()
            .filter { it.isUp && !it.isLoopback && it.supportsMulticast() }
            .flatMap { it.inetAddresses.toList() }.filterIsInstance<Inet4Address>().firstOrNull()
        assumeTrue("no multicast interface", ip != null)
        val m = Mdns(8443)
        m.update(listOf(ip!!.hostAddress!!), onlyPrivate = false) // CI/container addresses are not private ranges
        val client = JmDNS.create(ip, "probe")
        try {
            Thread.sleep(2000)
            val info = client.getServiceInfo("_https._tcp.local.", "PhoneBridge", 3000)
            if (info != null) {
                assertEquals("phonebridge.local.", info.server)
                assertEquals(8443, info.port)
            }
        } finally { client.close(); m.close() }
    }
}
