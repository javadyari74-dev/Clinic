package ir.bridge.phone

import android.content.Context
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.asn1.x509.BasicConstraints
import org.bouncycastle.asn1.x509.ExtendedKeyUsage
import org.bouncycastle.asn1.x509.Extension
import org.bouncycastle.asn1.x509.GeneralName
import org.bouncycastle.asn1.x509.GeneralNames
import org.bouncycastle.asn1.x509.KeyPurposeId
import org.bouncycastle.asn1.x509.KeyUsage
import org.bouncycastle.cert.jcajce.JcaX509ExtensionUtils
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.jce.provider.BouncyCastleProvider
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import java.io.ByteArrayInputStream
import java.io.File
import java.math.BigInteger
import java.net.Socket
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.Principal
import java.security.SecureRandom
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Date
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLServerSocketFactory
import javax.net.ssl.X509ExtendedKeyManager

/**
 * A private certificate authority that lives only on this phone.
 * The iPhone installs and trusts the CA once; after that the phone can issue
 * itself new server certificates whenever its addresses change, with no warnings.
 */
class CertManager(private val dir: File) {
    constructor(ctx: Context) : this(File(ctx.filesDir, "tls"))

    init { dir.mkdirs() }
    private val bc = BouncyCastleProvider()
    private val cf = CertificateFactory.getInstance("X.509")

    private lateinit var caCert: X509Certificate
    private lateinit var caKey: PrivateKey

    /** Certificate and key are swapped together so a handshake never sees a mismatched pair. */
    @Volatile private var leaf: Pair<X509Certificate, PrivateKey>? = null
    @Volatile private var leafNames: Set<String> = emptySet()

    init {
        loadOrCreateCa()
        loadLeaf()
    }

    val caDer: ByteArray get() = caCert.encoded

    /** SHA-256 of the CA, shown so the user can check they installed the right certificate. */
    val caFingerprint: String
        get() = java.security.MessageDigest.getInstance("SHA-256").digest(caCert.encoded)
            .take(8).joinToString(":") { "%02X".format(it) }

    /** Make sure the server certificate covers every name/IP the iPhone may use. */
    @Synchronized
    fun ensureNames(names: Set<String>) {
        val wanted = names.filter { it.isNotBlank() }.toSet()
        val current = leaf?.first
        val stillValid = current != null && current.notAfter.time - System.currentTimeMillis() > 30L * 86400_000
        if (stillValid && leafNames.containsAll(wanted)) return
        // Keep old names too, so a briefly-changed address does not invalidate a saved home-screen app.
        val all = (leafNames + wanted).toSortedSet().toList().takeLast(40).toSet()
        issueLeaf(all)
    }

    fun serverSocketFactory(): SSLServerSocketFactory {
        val ctx = SSLContext.getInstance("TLS")
        ctx.init(arrayOf(DynamicKeyManager()), null, SecureRandom())
        return ctx.serverSocketFactory
    }

    private inner class DynamicKeyManager : X509ExtendedKeyManager() {
        override fun getServerAliases(keyType: String?, issuers: Array<out Principal>?) = arrayOf("leaf")
        override fun chooseServerAlias(keyType: String?, issuers: Array<out Principal>?, socket: Socket?) = "leaf"
        override fun chooseEngineServerAlias(keyType: String?, issuers: Array<out Principal>?, engine: SSLEngine?) = "leaf"
        override fun getCertificateChain(alias: String?): Array<X509Certificate> = arrayOf(leaf!!.first, caCert)
        override fun getPrivateKey(alias: String?): PrivateKey = leaf!!.second
        override fun getClientAliases(keyType: String?, issuers: Array<out Principal>?) = null
        override fun chooseClientAlias(keyType: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?) = null
    }

    private fun ecKeyPair(): KeyPair = KeyPairGenerator.getInstance("EC").apply {
        initialize(ECGenParameterSpec("secp256r1"))
    }.generateKeyPair()

    private fun toPlatform(der: ByteArray) = cf.generateCertificate(ByteArrayInputStream(der)) as X509Certificate

    private fun loadKey(f: File): PrivateKey =
        KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(f.readBytes()))

    private fun loadOrCreateCa() {
        val certF = File(dir, "ca.der"); val keyF = File(dir, "ca.key")
        if (certF.exists() && keyF.exists()) {
            caCert = toPlatform(certF.readBytes()); caKey = loadKey(keyF); return
        }
        val kp = ecKeyPair()
        val name = X500Name("CN=PhoneBridge Private CA ${BigInteger(32, SecureRandom()).toString(16)},O=PhoneBridge")
        val now = System.currentTimeMillis()
        val ext = JcaX509ExtensionUtils()
        val b = JcaX509v3CertificateBuilder(
            name, BigInteger(64, SecureRandom()), Date(now - 86400_000), Date(now + 20L * 365 * 86400_000), name, kp.public
        )
            .addExtension(Extension.basicConstraints, true, BasicConstraints(0))
            .addExtension(Extension.keyUsage, true, KeyUsage(KeyUsage.keyCertSign or KeyUsage.cRLSign))
            .addExtension(Extension.subjectKeyIdentifier, false, ext.createSubjectKeyIdentifier(kp.public))
        val holder = b.build(JcaContentSignerBuilder("SHA256withECDSA").setProvider(bc).build(kp.private))
        certF.writeBytes(holder.encoded); keyF.writeBytes(kp.private.encoded)
        caCert = toPlatform(holder.encoded); caKey = kp.private
        File(dir, "leaf.der").delete()
    }

    private fun loadLeaf() {
        val certF = File(dir, "leaf.der"); val keyF = File(dir, "leaf.key"); val namesF = File(dir, "leaf.names")
        if (!certF.exists() || !keyF.exists()) { issueLeaf(setOf("localhost")); return }
        leaf = toPlatform(certF.readBytes()) to loadKey(keyF)
        leafNames = if (namesF.exists()) namesF.readLines().filter { it.isNotBlank() }.toSet() else emptySet()
    }

    private fun issueLeaf(names: Set<String>) {
        val kp = ecKeyPair()
        val now = System.currentTimeMillis()
        val sans = names.map { n ->
            if (isIp(n)) GeneralName(GeneralName.iPAddress, n) else GeneralName(GeneralName.dNSName, n)
        }.toTypedArray()
        val ext = JcaX509ExtensionUtils()
        val b = JcaX509v3CertificateBuilder(
            X500Name.getInstance(caCert.subjectX500Principal.encoded),
            BigInteger(64, SecureRandom()),
            Date(now - 86400_000),
            Date(now + 390L * 86400_000), // Apple rejects server certificates valid for more than 398 days
            X500Name("CN=${names.firstOrNull { !isIp(it) } ?: names.firstOrNull() ?: "phonebridge"}"),
            kp.public
        )
            .addExtension(Extension.basicConstraints, true, BasicConstraints(false))
            .addExtension(Extension.keyUsage, true, KeyUsage(KeyUsage.digitalSignature or KeyUsage.keyAgreement))
            .addExtension(Extension.extendedKeyUsage, false, ExtendedKeyUsage(KeyPurposeId.id_kp_serverAuth))
            .addExtension(Extension.subjectAlternativeName, false, GeneralNames(sans))
            .addExtension(Extension.authorityKeyIdentifier, false, ext.createAuthorityKeyIdentifier(caCert))
        val holder = b.build(JcaContentSignerBuilder("SHA256withECDSA").setProvider(bc).build(caKey))
        File(dir, "leaf.der").writeBytes(holder.encoded)
        File(dir, "leaf.key").writeBytes(kp.private.encoded)
        File(dir, "leaf.names").writeText(names.joinToString("\n"))
        leaf = toPlatform(holder.encoded) to kp.private
        leafNames = names
    }

    companion object {
        fun isIp(s: String) = s.matches(Regex("""\d{1,3}(\.\d{1,3}){3}""")) || s.contains(':')
    }
}
