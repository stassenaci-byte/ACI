package com.example.ui.screens

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Paint
import android.graphics.Path as AndroidPath
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Redo
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Save
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.example.ui.components.AciCard
import com.example.ui.theme.AciBlueBright
import com.example.ui.theme.AciBluePrimary
import com.example.ui.theme.CharcoalHairline
import java.io.File
import java.io.FileOutputStream

private data class DrawingStroke(
    val points: List<Offset>,
    val color: Color,
    val widthPx: Float
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun DrawingStudioScreen(
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val strokes = remember { mutableStateListOf<DrawingStroke>() }
    val undoneStrokes = remember { mutableStateListOf<DrawingStroke>() }
    var currentPoints by remember { mutableStateOf<List<Offset>>(emptyList()) }
    var selectedColor by remember { mutableStateOf(Color(0xFF38BDF8)) }
    var brushWidth by remember { mutableFloatStateOf(10f) }
    var canvasSize by remember { mutableStateOf(IntSize(900, 900)) }
    var bgBitmap by remember { mutableStateOf<Bitmap?>(null) }
    var bgImageBitmap by remember { mutableStateOf<ImageBitmap?>(null) }
    var bgDark by remember { mutableStateOf(true) }
    var lastSavedFile by remember { mutableStateOf<File?>(null) }

    val palette = remember {
        listOf(
            Color(0xFF38BDF8),
            Color(0xFFF8FAFC),
            Color(0xFF22C55E),
            Color(0xFFF59E0B),
            Color(0xFFEF4444),
            Color(0xFFA855F7),
            Color(0xFF0F172A)
        )
    }

    val photoPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri: Uri? ->
        if (uri != null) {
            runCatching {
                context.contentResolver.openInputStream(uri)?.use { stream ->
                    val decoded = BitmapFactory.decodeStream(stream)
                    if (decoded != null) {
                        bgBitmap = decoded
                        bgImageBitmap = decoded.asImageBitmap()
                    }
                }
            }.onFailure {
                Toast.makeText(context, "Could not load selected image.", Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun exportPng(shareAfter: Boolean) {
        val w = canvasSize.width.coerceAtLeast(512)
        val h = canvasSize.height.coerceAtLeast(512)
        runCatching {
            val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            val androidCanvas = android.graphics.Canvas(out)
            androidCanvas.drawColor(if (bgDark) 0xFF0F172A.toInt() else 0xFFFFFFFF.toInt())

            bgBitmap?.let { bmp ->
                val destRect = android.graphics.Rect(0, 0, w, h)
                androidCanvas.drawBitmap(bmp, null, destRect, null)
            }

            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeCap = Paint.Cap.ROUND
                strokeJoin = Paint.Join.ROUND
            }
            strokes.forEach { stroke ->
                if (stroke.points.isEmpty()) return@forEach
                paint.color = stroke.color.toArgb()
                paint.strokeWidth = stroke.widthPx
                val path = AndroidPath()
                val first = stroke.points.first()
                path.moveTo(first.x, first.y)
                for (i in 1 until stroke.points.size) {
                    val p = stroke.points[i]
                    path.lineTo(p.x, p.y)
                }
                if (stroke.points.size == 1) {
                    androidCanvas.drawPoint(first.x, first.y, paint)
                } else {
                    androidCanvas.drawPath(path, paint)
                }
            }

            val dir = File(context.filesDir, "creations").apply { mkdirs() }
            val file = File(dir, "aci-drawing-${System.currentTimeMillis()}.png")
            FileOutputStream(file).use { fos ->
                out.compress(Bitmap.CompressFormat.PNG, 100, fos)
            }
            lastSavedFile = file
            Toast.makeText(context, "Saved PNG: ${file.name}", Toast.LENGTH_SHORT).show()

            if (shareAfter) {
                val contentUri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    file
                )
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "image/png"
                    putExtra(Intent.EXTRA_STREAM, contentUri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                context.startActivity(Intent.createChooser(sendIntent, "Share Drawing PNG"))
            }
        }.onFailure { err ->
            Toast.makeText(context, "Export failed: ${err.message}", Toast.LENGTH_SHORT).show()
        }
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        AciCard(elevated = true) {
            Text(
                text = "Drawing & Photo Annotation Studio",
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onBackground
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "100% on-device, zero-cost Compose Canvas editor. Sketch freely or annotate photos from the zero-permission Android Photo Picker, then export or share real PNG files.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(340.dp)
                .clip(RoundedCornerShape(14.dp))
                .border(1.dp, CharcoalHairline, RoundedCornerShape(14.dp))
                .background(if (bgDark) Color(0xFF0F172A) else Color.White)
                .onSizeChanged { canvasSize = it }
                .pointerInput(selectedColor, brushWidth) {
                    detectDragGestures(
                        onDragStart = { offset ->
                            currentPoints = listOf(offset)
                        },
                        onDrag = { change, _ ->
                            change.consume()
                            currentPoints = currentPoints + change.position
                        },
                        onDragEnd = {
                            if (currentPoints.isNotEmpty()) {
                                strokes.add(
                                    DrawingStroke(
                                        points = currentPoints,
                                        color = selectedColor,
                                        widthPx = brushWidth
                                    )
                                )
                                undoneStrokes.clear()
                                currentPoints = emptyList()
                            }
                        },
                        onDragCancel = {
                            currentPoints = emptyList()
                        }
                    )
                }
                .testTag("drawing_canvas")
        ) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                bgImageBitmap?.let { img ->
                    drawImage(
                        image = img,
                        dstOffset = IntOffset.Zero,
                        dstSize = IntSize(size.width.toInt(), size.height.toInt())
                    )
                }
                val drawStroke: (List<Offset>, Color, Float) -> Unit = { pts, color, w ->
                    if (pts.size == 1) {
                        drawCircle(color = color, radius = w / 2f, center = pts.first())
                    } else if (pts.size > 1) {
                        val p = Path().apply {
                            moveTo(pts.first().x, pts.first().y)
                            for (i in 1 until pts.size) {
                                lineTo(pts[i].x, pts[i].y)
                            }
                        }
                        drawPath(
                            path = p,
                            color = color,
                            style = Stroke(width = w, cap = StrokeCap.Round, join = StrokeJoin.Round)
                        )
                    }
                }
                strokes.forEach { s -> drawStroke(s.points, s.color, s.widthPx) }
                if (currentPoints.isNotEmpty()) {
                    drawStroke(currentPoints, selectedColor, brushWidth)
                }
            }
        }

        AciCard {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                palette.forEach { color ->
                    val isSelected = selectedColor == color
                    Box(
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .size(34.dp)
                            .clip(CircleShape)
                            .background(color)
                            .border(
                                width = if (isSelected) 3.dp else 1.dp,
                                color = if (isSelected) AciBlueBright else CharcoalHairline,
                                shape = CircleShape
                            )
                            .clickable { selectedColor = color }
                    )
                }
            }
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = "Brush size: ${brushWidth.toInt()} px",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Slider(
                value = brushWidth,
                onValueChange = { brushWidth = it },
                valueRange = 2f..40f,
                modifier = Modifier.fillMaxWidth()
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row {
                    IconButton(
                        onClick = {
                            if (strokes.isNotEmpty()) {
                                undoneStrokes.add(strokes.removeAt(strokes.lastIndex))
                            }
                        },
                        enabled = strokes.isNotEmpty(),
                        modifier = Modifier.minimumInteractiveComponentSize().testTag("drawing_undo_button")
                    ) {
                        Icon(Icons.AutoMirrored.Outlined.Undo, contentDescription = "Undo stroke")
                    }
                    IconButton(
                        onClick = {
                            if (undoneStrokes.isNotEmpty()) {
                                strokes.add(undoneStrokes.removeAt(undoneStrokes.lastIndex))
                            }
                        },
                        enabled = undoneStrokes.isNotEmpty(),
                        modifier = Modifier.minimumInteractiveComponentSize().testTag("drawing_redo_button")
                    ) {
                        Icon(Icons.AutoMirrored.Outlined.Redo, contentDescription = "Redo stroke")
                    }
                    IconButton(
                        onClick = {
                            strokes.clear()
                            undoneStrokes.clear()
                            bgBitmap = null
                            bgImageBitmap = null
                        },
                        modifier = Modifier.minimumInteractiveComponentSize().testTag("drawing_clear_button")
                    ) {
                        Icon(Icons.Outlined.DeleteOutline, contentDescription = "Clear canvas")
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(
                        selected = bgDark,
                        onClick = { bgDark = !bgDark },
                        label = { Text(if (bgDark) "Dark BG" else "Light BG") }
                    )
                    OutlinedButton(
                        onClick = {
                            photoPicker.launch(
                                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                            )
                        },
                        modifier = Modifier.minimumInteractiveComponentSize().testTag("drawing_import_photo_button")
                    ) {
                        Icon(Icons.Outlined.Image, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.size(4.dp))
                        Text("Photo")
                    }
                }
            }
            Spacer(modifier = Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                Button(
                    onClick = { exportPng(shareAfter = false) },
                    colors = ButtonDefaults.buttonColors(containerColor = AciBluePrimary),
                    modifier = Modifier
                        .weight(1f)
                        .minimumInteractiveComponentSize()
                        .testTag("drawing_save_png_button")
                ) {
                    Icon(Icons.Outlined.Save, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.size(6.dp))
                    Text("Save PNG")
                }
                OutlinedButton(
                    onClick = { exportPng(shareAfter = true) },
                    modifier = Modifier
                        .weight(1f)
                        .minimumInteractiveComponentSize()
                        .testTag("drawing_share_png_button")
                ) {
                    Icon(Icons.Outlined.Share, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.size(6.dp))
                    Text("Share PNG")
                }
            }
            lastSavedFile?.let { file ->
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = "Saved locally: ${file.name} (${file.length()} bytes)",
                    style = MaterialTheme.typography.labelSmall,
                    color = AciBlueBright
                )
            }
        }
    }
}
