package com.example.core.data

import android.content.Context
import com.example.core.model.BackgroundTask
import com.example.core.model.TaskStatus
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Small, bounded task journal. Its records survive app restarts. Active work is deliberately not resumed after process death:
 * it is restored as Failed/Interrupted until its owning controller can safely retry it.
 */
class TaskTracker(context: Context? = null) {
    private val preferences = context?.applicationContext?.getSharedPreferences(
        "aci_task_journal_v1",
        Context.MODE_PRIVATE
    )

    private val mutationLock = Any()
    private val _tasks = MutableStateFlow(loadTasks())
    val tasks: StateFlow<List<BackgroundTask>> = _tasks.asStateFlow()

    fun startTask(title: String, detail: String): String {
        val task = BackgroundTask(
            id = UUID.randomUUID().toString(),
            title = title,
            detail = detail,
            status = TaskStatus.Running,
            progress = 0f,
            startedAtMillis = System.currentTimeMillis()
        )
        mutate { list -> (listOf(task) + list).take(MAX_TASKS) }
        return task.id
    }

    fun updateProgress(id: String, progress: Float, detail: String? = null) {
        val bounded = progress.coerceIn(0f, 0.99f)
        mutate { list ->
            list.map { task ->
                if (task.id == id && task.status == TaskStatus.Running) {
                    task.copy(progress = bounded, detail = detail ?: task.detail)
                } else task
            }
        }
    }

    fun completeTask(id: String, detail: String) {
        val now = System.currentTimeMillis()
        mutate { list ->
            list.map {
                if (it.id == id) it.copy(
                    detail = detail,
                    status = TaskStatus.Completed,
                    progress = 1f,
                    finishedAtMillis = now
                ) else it
            }
        }
    }

    fun failTask(id: String, detail: String) {
        val now = System.currentTimeMillis()
        mutate { list ->
            list.map {
                if (it.id == id) it.copy(
                    detail = detail,
                    status = TaskStatus.Failed,
                    finishedAtMillis = now
                ) else it
            }
        }
    }

    fun clearCompleted() {
        mutate { list -> list.filter { it.status != TaskStatus.Completed } }
    }

    private fun mutate(transform: (List<BackgroundTask>) -> List<BackgroundTask>) {
        synchronized(mutationLock) {
            _tasks.update { current -> transform(current).take(MAX_TASKS) }
            persist(_tasks.value)
        }
    }

    private fun loadTasks(): List<BackgroundTask> {
        val stored = preferences?.getString(KEY_TASKS, null) ?: return emptyList()
        return runCatching {
            val array = JSONArray(stored)
            val restored = buildList {
                for (index in 0 until array.length().coerceAtMost(MAX_TASKS)) {
                    val item = array.optJSONObject(index) ?: continue
                    val status = runCatching {
                        TaskStatus.valueOf(item.optString("status"))
                    }.getOrDefault(TaskStatus.Failed)
                    val wasRunning = status == TaskStatus.Running
                    val rawProgress = item.opt("progress")
                    val progress = if (rawProgress == null || rawProgress == JSONObject.NULL) null
                        else (rawProgress as? Number)?.toFloat()?.coerceIn(0f, 1f)
                    add(
                        BackgroundTask(
                            id = item.optString("id"),
                            title = item.optString("title"),
                            detail = if (wasRunning) {
                                "Interrupted when ACI stopped. " + item.optString("detail")
                            } else item.optString("detail"),
                            status = if (wasRunning) TaskStatus.Failed else status,
                            progress = if (wasRunning) progress?.coerceAtMost(0.99f) else progress,
                            startedAtMillis = item.optLong("startedAtMillis"),
                            finishedAtMillis = if (wasRunning) System.currentTimeMillis()
                                else item.optLong("finishedAtMillis").takeIf { it > 0L }
                        )
                    )
                }
            }
            if (restored.any { it.detail.startsWith("Interrupted when ACI stopped.") }) {
                persist(restored)
            }
            restored
        }.getOrDefault(emptyList())
    }

    private fun persist(tasks: List<BackgroundTask>) {
        val store = preferences ?: return
        val array = JSONArray()
        tasks.take(MAX_TASKS).forEach { task ->
            array.put(
                JSONObject()
                    .put("id", task.id)
                    .put("title", task.title)
                    .put("detail", task.detail)
                    .put("status", task.status.name)
                    .put("progress", task.progress ?: JSONObject.NULL)
                    .put("startedAtMillis", task.startedAtMillis)
                    .put("finishedAtMillis", task.finishedAtMillis ?: JSONObject.NULL)
            )
        }
        store.edit().putString(KEY_TASKS, array.toString()).apply()
    }

    private companion object {
        const val KEY_TASKS = "tasks"
        const val MAX_TASKS = 20
    }
}
