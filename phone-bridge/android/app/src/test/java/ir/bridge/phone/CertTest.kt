package ir.bridge.phone

import fi.iki.elonen.NanoHTTPD
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.net.URL
import java.nio.file.Files
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory

class CertTest {
    @Test
    fun httpsServerIsTrustedThroughPrivateCaOnly() {
        val dir = Files.createTempDirectory("tls").toFile()
        val cm = CertManager(dir)
        cm.ensureNames(setOf("127.0.0.1", "myhome.example.org"))

        val server = object : NanoHTTPD(18443) {
            override fun serve(session: IHTTPSession) = newFixedLengthResponse("pong")
        }
        server.makeSecure(cm.serverSocketFactory(), null)
        server.start(5000, false)
        try {
            val ca = CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(cm.caDer)) as X509Certificate
            val ks = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null); setCertificateEntry("ca", ca) }
            val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(ks) }
            val ssl = SSLContext.getInstance("TLS").apply { init(null, tmf.trustManagers, null) }
            val c = URL("https://127.0.0.1:18443/ping").openConnection(java.net.Proxy.NO_PROXY) as HttpsURLConnection
            c.sslSocketFactory = ssl.socketFactory // default hostname verifier stays on: IP must be in SAN
            assertEquals("pong", c.inputStream.bufferedReader().readText())

            val leaf = c.serverCertificates[0] as X509Certificate
            val sans = leaf.subjectAlternativeNames.map { it[1].toString() }.toSet()
            assertTrue(sans.containsAll(setOf("127.0.0.1", "myhome.example.org")))
            assertTrue(leaf.extendedKeyUsage.contains("1.3.6.1.5.5.7.3.1"))
            val days = (leaf.notAfter.time - leaf.notBefore.time) / 86400_000
            assertTrue("leaf validity $days days must be <= 398 for Apple", days <= 398)
        } finally {
            server.stop()
        }

        // Reloading from disk keeps the same CA (the iPhone must not need to re-install it).
        assertTrue(CertManager(dir).caDer.contentEquals(cm.caDer))
    }
}
