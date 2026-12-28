package com.example

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.viewmodel.compose.viewModel
import coil.Coil
import com.example.core.di.AciAppContainer
import com.example.core.media.AciImageLoader
import com.example.ui.AciAppShell
import com.example.ui.AciViewModel
import com.example.ui.theme.AciTheme

class MainActivity : ComponentActivity() {

    private val appContainer by lazy { AciAppContainer(applicationContext) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
        )
        Coil.setImageLoader(AciImageLoader.get(applicationContext))
        setContent {
            AciTheme {
                val aciViewModel: AciViewModel = viewModel(
                    factory = AciViewModel.Factory(appContainer)
                )
                AciAppShell(viewModel = aciViewModel)
            }
        }
    }
}
