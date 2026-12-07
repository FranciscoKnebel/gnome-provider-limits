package com.franciscoknebel.providerlimits

import android.app.Application
import com.franciscoknebel.providerlimits.di.AppContainer

class ProviderLimitsApplication : Application() {
    val container: AppContainer by lazy { AppContainer(this) }
}
