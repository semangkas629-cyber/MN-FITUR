package com.mnfitur.app

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

internal data class PairingDevice(val id: String, val label: String, val role: String, val status: String)
internal data class ApiReply(
    val status: String,
    val code: String = "",
    val token: String = "",
    val detail: String = "",
    val devices: List<PairingDevice> = emptyList(),
    val sessionId: String = "",
    val connectedAt: Long = 0L,
    val history: List<String> = emptyList(),
    val usageReports: List<SharedUsageReport> = emptyList()
)

internal object PairingApi {
    suspend fun request(baseUrl: String, path: String, method: String = "GET", body: JSONObject? = null, bearer: String = ""): ApiReply = withContext(Dispatchers.IO) {
        val cleanBase = baseUrl.trim().trimEnd('/')
        require(cleanBase.startsWith("https://")) {
            "Gunakan URL HTTPS untuk koneksi backend."
        }
        val connection = (URL(cleanBase + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 10000
            readTimeout = 10000
            setRequestProperty("Accept", "application/json")
            if (bearer.isNotBlank()) setRequestProperty("Authorization", "Bearer $bearer")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
        }
        try {
            if (body != null) connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val statusCode = connection.responseCode
            val stream = if (statusCode in 200..299) connection.inputStream else connection.errorStream
            val raw = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            val json = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }
            if (statusCode !in 200..299) throw IllegalStateException(json.optString("error", "Server mengembalikan HTTP $statusCode"))
            val deviceArray = json.optJSONArray("devices")
            val deviceDetails = buildList {
                if (deviceArray != null) for (index in 0 until deviceArray.length()) {
                    val item = deviceArray.optJSONObject(index) ?: continue
                    val label = item.optString("label")
                    if (label.isNotBlank()) add(PairingDevice(
                        id = item.optString("id"),
                        label = label,
                        role = item.optString("role"),
                        status = item.optString("status", "session_active")
                    ))
                }
            }
            val historyArray = json.optJSONArray("history")
            val historyItems = buildList {
                if (historyArray != null) for (index in 0 until historyArray.length()) {
                    val item = historyArray.optJSONObject(index) ?: continue
                    val event = item.optString("event")
                    val label = item.optString("guestLabel", "Perangkat")
                    val at = item.optLong("eventAt", 0L)
                    val whenText = if (at > 0L) SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.getDefault()).format(Date(at)) else "waktu tidak tersedia"
                    val eventText = when (event) {
                        "guest_disconnected" -> "Tamu diputuskan"
                        "revoked" -> "Sesi dicabut"
                        "expired" -> "Sesi kedaluwarsa"
                        else -> event
                    }
                    add("$eventText · $label · $whenText")
                }
            }
            val reportArray = json.optJSONArray("reports")
            val reportDetails = buildList {
                if (reportArray != null) for (index in 0 until reportArray.length()) {
                    val report = reportArray.optJSONObject(index) ?: continue
                    val appArray = report.optJSONArray("apps")
                    val apps = buildList {
                        if (appArray != null) for (appIndex in 0 until appArray.length()) {
                            val app = appArray.optJSONObject(appIndex) ?: continue
                            val duration = app.optLong("durationMs", 0L)
                            add(UsageRow(app.optString("app", "Aplikasi"), "", duration))
                        }
                    }
                    val hourArray = report.optJSONArray("hours")
                    val hours = buildList {
                        if (hourArray != null) for (hourIndex in 0 until hourArray.length()) {
                            val hour = hourArray.optJSONObject(hourIndex) ?: continue
                            add(HourUsage(hour.optLong("hourStart", 0L), hour.optLong("durationMs", 0L)))
                        }
                    }
                    add(SharedUsageReport(report.optString("deviceLabel", "Perangkat"), report.optString("role", "device"), report.optLong("recordedAt", 0L), apps, hours))
                }
            }
            ApiReply(
                status = json.optString("status", if (json.optBoolean("ok")) "ok" else ""),
                code = json.optString("code"),
                token = json.optString("deviceToken"),
                detail = json.optString("message", json.optString("guestLabel")),
                devices = deviceDetails,
                sessionId = json.optString("sessionId"),
                connectedAt = json.optLong("connectedAt", 0L),
                history = historyItems,
                usageReports = reportDetails
            )
        } finally { connection.disconnect() }
    }
}
