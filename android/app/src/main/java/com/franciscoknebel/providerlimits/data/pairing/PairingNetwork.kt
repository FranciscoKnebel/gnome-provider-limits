package com.franciscoknebel.providerlimits.data.pairing

import com.franciscoknebel.providerlimits.data.remote.RemoteOrigin
import java.net.InetAddress
import java.net.UnknownHostException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal suspend fun requiresNetworkWarning(
    origin: RemoteOrigin,
    resolve: (String) -> Array<InetAddress> = InetAddress::getAllByName,
): Boolean = withContext(Dispatchers.IO) {
    val addresses = try {
        resolve(origin.url.host)
    } catch (_: UnknownHostException) {
        return@withContext true
    }
    addresses.isEmpty() || addresses.any { !isPrivateAddress(it) }
}

private fun isPrivateAddress(address: InetAddress): Boolean {
    if (address.isLoopbackAddress || address.isLinkLocalAddress || address.isSiteLocalAddress) {
        return true
    }
    val bytes = address.address
    val first = bytes[0].toInt() and 0xff
    if (bytes.size == 16) return (first and 0xfe) == 0xfc
    val second = bytes[1].toInt() and 0xff
    return first == 100 && second in 64..127
}
