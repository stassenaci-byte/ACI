package com.example.core.data

import com.example.core.model.BackgroundTask
import com.example.core.model.TaskStatus
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.util.UUID

class TaskTracker {
    private val _tasks = MutableStateFlow<List<BackgroundTask>>(emptyList())
    val tasks: StateFlow<List<BackgroundTask>> = _tasks.asStateFlow()

    fun startTask(title: String, detail: String): String {
        val id = UUID.randomUUID().toString()
        val task = BackgroundTask(
            id = id,
            title = title,
            detail = detail,
            status = TaskStatus.Running,
            progress = null,
            startedAtMillis = System.currentTimeMillis()
        )
        _tasks.update { list -> (listOf(task) + list).take(20) }
        return id
    }

    fun completeTask(id: String, detail: String) {
        val now = System.currentTimeMillis()
        _tasks.update { list ->
            list.map {
                if (it.id == id) {
                    it.copy(
                        detail = detail,
                        status = TaskStatus.Completed,
                        progress = 1f,
                        finishedAtMillis = now
                    )
                } else {
                    it
                }
            }
        }
    }

    fun failTask(id: String, detail: String) {
        val now = System.currentTimeMillis()
        _tasks.update { list ->
            list.map {
                if (it.id == id) {
                    it.copy(
                        detail = detail,
                        status = TaskStatus.Failed,
                        finishedAtMillis = now
                    )
                } else {
                    it
                }
            }
        }
    }

    fun clearCompleted() {
        _tasks.update { list -> list.filter { it.status == TaskStatus.Running } }
    }
}
