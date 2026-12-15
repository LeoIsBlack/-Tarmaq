package kz.tarmaq.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ServerAddressTest {
    @Test
    fun ipWithoutPortGetsTarmaqPort() {
        assertEquals("http://192.168.1.10:3000", ServerAddress.normalize("192.168.1.10"))
    }

    @Test
    fun keepsExplicitPort() {
        assertEquals("http://192.168.8.37:3000", ServerAddress.normalize("192.168.8.37:3000"))
        assertEquals("http://10.0.0.5:8080", ServerAddress.normalize("http://10.0.0.5:8080/"))
    }

    @Test
    fun qrFromComputerAndPassLinkGiveTheSameServer() {
        assertEquals("http://192.168.8.37:3000", ServerAddress.normalize("http://192.168.8.37:3000"))
        assertEquals("http://192.168.8.37:3000", ServerAddress.normalize("http://192.168.8.37:3000/pass/TARMAQ%3Aabc"))
    }

    @Test
    fun forgivesTsdKeypadTypos() {
        assertEquals("http://192.168.1.10:3000", ServerAddress.normalize(" 192,168,1,10 "))
        assertEquals("http://192.168.1.10:3000", ServerAddress.normalize("192.168.001.010"))
        assertEquals("http://192.168.1.10:3000", ServerAddress.normalize("HTTP://192.168.1.10:3000"))
    }

    @Test
    fun domainUsesSchemePort() {
        assertEquals("http://tarmaq.example.kz", ServerAddress.normalize("tarmaq.example.kz"))
        assertEquals("https://tarmaq.example.kz", ServerAddress.normalize("https://tarmaq.example.kz/"))
        assertEquals("http://shop-pc:3000", ServerAddress.normalize("shop-pc"))
    }

    @Test
    fun rejectsThingsThatAreNotAddresses() {
        assertNull(ServerAddress.normalize(""))
        assertNull(ServerAddress.normalize("   "))
        assertNull(ServerAddress.normalize(null))
        assertNull(ServerAddress.normalize("TARMAQ:7f3a9c"))
        assertNull(ServerAddress.normalize("4870001234567"))
        assertNull(ServerAddress.normalize("192.168.1.300"))
        assertNull(ServerAddress.normalize("ftp://192.168.1.10"))
        assertNull(ServerAddress.normalize("192.168.1.10:99999"))
        assertNull(ServerAddress.normalize("x".repeat(300)))
    }

    @Test
    fun originMatchesLikeABrowser() {
        assertEquals("http://192.168.1.10:3000", ServerAddress.originOf("http://192.168.1.10:3000/assets/index.js?v=1"))
        assertEquals("http://192.168.1.10", ServerAddress.originOf("http://192.168.1.10:80/"))
        assertEquals("https://tarmaq.kz", ServerAddress.originOf("https://TARMAQ.kz:443/pass/x"))
        assertNull(ServerAddress.originOf("tel:+77071234567"))
        assertEquals("https://wa.me", ServerAddress.originOf("https://wa.me/77071234567?text=hi"))
        assertNull(ServerAddress.originOf("not a url"))
    }

    @Test
    fun displayDropsScheme() {
        assertEquals("192.168.1.10:3000", ServerAddress.display("http://192.168.1.10:3000"))
    }
}
