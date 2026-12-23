package com.franciscoknebel.providerlimits.di

import androidx.compose.runtime.staticCompositionLocalOf

class AppContainer

val LocalAppContainer = staticCompositionLocalOf<AppContainer> {
    error("Provider Limits application container is unavailable")
}
