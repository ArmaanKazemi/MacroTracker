package app.pithos.android

import android.content.Intent
import android.net.Uri
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.HydrationRecord
import androidx.health.connect.client.records.MealType
import androidx.health.connect.client.records.NutritionRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.health.connect.client.units.Energy
import androidx.health.connect.client.units.Mass
import androidx.health.connect.client.units.Volume
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

/**
 * window.PithosAndroid in the web app.
 *
 *   PithosAndroid.status()     -> "available" | "update" | "unavailable"
 *   PithosAndroid.send(json)   -> writes one day to Health Connect; the result comes back
 *                                 through window.__pithosHealthDone({ ok, message })
 *   PithosAndroid.check(date)  -> reads back what Pithos stored for that day; the result comes back
 *                                 through window.__pithosHealthCheck({ ok, message, meals, waterMl })
 *   PithosAndroid.openSettings() -> opens Health Connect (permissions and stored data)
 *   PithosAndroid.version()    -> the app's version name
 *
 * The day is { date, meals: [{ key, label, has, start, end, n: { kcal, protein, ... } }], waterMl }.
 * Each meal is one NutritionRecord with a fixed client id ("pithos-<date>-<meal>"), so sending
 * the same day again updates it instead of adding a duplicate; a meal that is now empty is deleted.
 */
class HealthBridge(private val activity: MainActivity, private val web: WebView) {
    @Volatile var pageHost: String? = null
    private var pending: String? = null
    private var pendingCheck: String? = null

    private val readPermissions = setOf(
        HealthPermission.getReadPermission(NutritionRecord::class),
        HealthPermission.getReadPermission(HydrationRecord::class),
    )

    private val permissions = setOf(
        HealthPermission.getWritePermission(NutritionRecord::class),
        HealthPermission.getWritePermission(HydrationRecord::class),
    )

    @JavascriptInterface
    fun status(): String = when (HealthConnectClient.getSdkStatus(activity)) {
        HealthConnectClient.SDK_AVAILABLE -> "available"
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update"
        else -> "unavailable"
    }

    @JavascriptInterface
    fun send(json: String) {
        activity.runOnUiThread {
            // Only the Pithos page may write
            if (Uri.parse(web.url ?: "").host != MainActivity.HOST) return@runOnUiThread reply(false, "Not the Pithos page.")
            activity.lifecycleScope.launch { start(json) }
        }
    }

    @JavascriptInterface
    fun version(): String = runCatching { activity.packageManager.getPackageInfo(activity.packageName, 0).versionName ?: "" }.getOrDefault("")

    @JavascriptInterface
    fun openSettings() {
        activity.runOnUiThread {
            val ok = runCatching { activity.startActivity(Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS)) }.isSuccess
            if (!ok) runCatching { activity.startActivity(Intent("android.health.connect.action.HEALTH_HOME_SETTINGS")) }
        }
    }

    @JavascriptInterface
    fun check(date: String) {
        activity.runOnUiThread {
            if (Uri.parse(web.url ?: "").host != MainActivity.HOST) return@runOnUiThread
            activity.lifecycleScope.launch { startCheck(date) }
        }
    }

    private suspend fun startCheck(date: String) {
        if (status() != "available") return checkReply(JSONObject().put("ok", false).put("message", "Health Connect isn't available or needs updating."))
        val client = HealthConnectClient.getOrCreate(activity)
        val granted = client.permissionController.getGrantedPermissions()
        if (!granted.containsAll(readPermissions)) {
            pendingCheck = date
            activity.healthPermissions.launch(readPermissions)
            return
        }
        read(client, date)
    }

    /** What Pithos has stored in Health Connect for a day: each meal record, and the water. */
    private suspend fun read(client: HealthConnectClient, dateText: String) {
        try {
            val date = LocalDate.parse(dateText)
            val zone = ZoneId.systemDefault()
            val range = TimeRangeFilter.between(date.atStartOfDay(zone).toInstant(), date.plusDays(1).atStartOfDay(zone).toInstant())
            val mine = setOf(DataOrigin(activity.packageName))
            val food = client.readRecords(ReadRecordsRequest(NutritionRecord::class, timeRangeFilter = range, dataOriginFilter = mine)).records
            val water = client.readRecords(ReadRecordsRequest(HydrationRecord::class, timeRangeFilter = range, dataOriginFilter = mine)).records
            val meals = JSONArray()
            for (r in food.sortedBy { it.startTime }) {
                meals.put(JSONObject()
                    .put("name", r.name ?: "")
                    .put("time", r.startTime.atZone(zone).toLocalTime().toString().take(5))
                    .put("kcal", r.energy?.inKilocalories ?: 0.0)
                    .put("protein", r.protein?.inGrams ?: 0.0))
            }
            checkReply(JSONObject().put("ok", true).put("message", "").put("meals", meals)
                .put("waterMl", water.sumOf { it.volume.inMilliliters }))
        } catch (e: Exception) {
            checkReply(JSONObject().put("ok", false).put("message", e.message ?: e.toString()))
        }
    }

    private fun checkReply(result: JSONObject) {
        activity.runOnUiThread { web.evaluateJavascript("window.__pithosHealthCheck && window.__pithosHealthCheck($result)", null) }
    }

    private suspend fun start(json: String) {
        when (status()) {
            "update" -> {
                // Health Connect needs installing or updating (Android 13 and older)
                runCatching {
                    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata&url=healthconnect%3A%2F%2Fonboarding")).setPackage("com.android.vending"))
                }
                return reply(false, "Install or update Health Connect, then tap Send again.")
            }
            "unavailable" -> return reply(false, "Health Connect isn't available on this phone.")
        }
        val client = HealthConnectClient.getOrCreate(activity)
        val granted = client.permissionController.getGrantedPermissions()
        if (!granted.containsAll(permissions)) {
            pending = json
            activity.healthPermissions.launch(permissions)
            return
        }
        write(client, json)
    }

    fun onPermissionResult(granted: Set<String>) {
        pendingCheck?.let { date ->
            pendingCheck = null
            if (!granted.containsAll(readPermissions)) return checkReply(JSONObject().put("ok", false).put("message", "To check, Pithos needs permission to read the nutrition and water it wrote."))
            activity.lifecycleScope.launch { read(HealthConnectClient.getOrCreate(activity), date) }
            return
        }
        val json = pending ?: return
        pending = null
        if (!granted.containsAll(permissions)) return reply(false, "Pithos needs permission to write nutrition and water to Health Connect.")
        activity.lifecycleScope.launch { write(HealthConnectClient.getOrCreate(activity), json) }
    }

    private suspend fun write(client: HealthConnectClient, json: String) {
        try {
            val day = JSONObject(json)
            val date = LocalDate.parse(day.getString("date"))
            val zone = ZoneId.systemDefault()
            val version = System.currentTimeMillis()
            val records = mutableListOf<Record>()
            val emptyMeals = mutableListOf<String>()
            val meals = day.getJSONArray("meals")
            for (i in 0 until meals.length()) {
                val m = meals.getJSONObject(i)
                val key = m.getString("key")
                val id = "pithos-$date-$key"
                if (!m.optBoolean("has")) { emptyMeals += id; continue }
                val start = date.atTime(LocalTime.parse(m.getString("start"))).atZone(zone)
                var end = date.atTime(LocalTime.parse(m.getString("end"))).atZone(zone)
                if (!end.isAfter(start)) end = start.plusMinutes(1)
                val n = m.getJSONObject("n")
                fun num(k: String): Double? = if (n.has(k) && !n.isNull(k)) n.getDouble(k).takeIf { it > 0 } else null
                fun g(k: String) = num(k)?.let { Mass.grams(it) }
                fun mg(k: String) = num(k)?.let { Mass.milligrams(it) }
                fun ug(k: String) = num(k)?.let { Mass.micrograms(it) }
                records += NutritionRecord(
                    startTime = start.toInstant(), startZoneOffset = start.offset,
                    endTime = end.toInstant(), endZoneOffset = end.offset,
                    energy = num("kcal")?.let { Energy.kilocalories(it) },
                    protein = g("protein"), totalCarbohydrate = g("carbs"), totalFat = g("fat"),
                    sugar = g("sugars"), saturatedFat = g("satfat"), dietaryFiber = g("fibre"),
                    sodium = mg("sodium"), potassium = mg("potassium"), calcium = mg("calcium"),
                    iron = mg("iron"), magnesium = mg("magnesium"), zinc = mg("zinc"),
                    phosphorus = mg("phosphorus"), copper = mg("copper"), manganese = mg("manganese"),
                    vitaminA = ug("vitA"), vitaminC = mg("vitC"), vitaminD = ug("vitD"), vitaminE = mg("vitE"),
                    vitaminK = ug("vitK"), thiamin = mg("vitB1"), riboflavin = mg("vitB2"), niacin = mg("vitB3"),
                    pantothenicAcid = mg("vitB5"), vitaminB6 = mg("vitB6"), biotin = ug("vitB7"),
                    folate = ug("folate"), vitaminB12 = ug("vitB12"), iodine = ug("iodine"), selenium = ug("selenium"),
                    chromium = ug("chromium"), molybdenum = ug("molybdenum"), chloride = mg("chloride"),
                    name = m.optString("label").ifBlank { null },
                    mealType = mealType(key),
                    metadata = Metadata(clientRecordId = id, clientRecordVersion = version),
                )
            }
            // Water: one record for the day, from midnight to now (or to the end of a past day)
            val waterId = "pithos-$date-water"
            val ml = day.optDouble("waterMl", 0.0)
            if (ml > 0) {
                val dayStart = date.atStartOfDay(zone)
                val dayEnd = date.plusDays(1).atStartOfDay(zone).minusMinutes(1)
                val now = Instant.now().atZone(zone)
                var end = if (now.isBefore(dayEnd)) now else dayEnd
                if (!end.isAfter(dayStart)) end = dayStart.plusMinutes(1)
                records += HydrationRecord(
                    startTime = dayStart.toInstant(), startZoneOffset = dayStart.offset,
                    endTime = end.toInstant(), endZoneOffset = end.offset,
                    volume = Volume.milliliters(ml),
                    metadata = Metadata(clientRecordId = waterId, clientRecordVersion = version),
                )
            }
            if (records.isNotEmpty()) client.insertRecords(records)
            if (emptyMeals.isNotEmpty()) client.deleteRecords(NutritionRecord::class, emptyList(), emptyMeals)
            if (ml <= 0) client.deleteRecords(HydrationRecord::class, emptyList(), listOf(waterId))
            reply(true, "")
        } catch (e: Exception) {
            reply(false, e.message ?: e.toString())
        }
    }

    private fun mealType(key: String) = when (key) {
        "breakfast" -> MealType.MEAL_TYPE_BREAKFAST
        "lunch" -> MealType.MEAL_TYPE_LUNCH
        "dinner" -> MealType.MEAL_TYPE_DINNER
        "snacks" -> MealType.MEAL_TYPE_SNACK
        else -> MealType.MEAL_TYPE_UNKNOWN
    }

    private fun reply(ok: Boolean, message: String) {
        val result = JSONObject().put("ok", ok).put("message", message).toString()
        activity.runOnUiThread { web.evaluateJavascript("window.__pithosHealthDone && window.__pithosHealthDone($result)", null) }
    }
}
