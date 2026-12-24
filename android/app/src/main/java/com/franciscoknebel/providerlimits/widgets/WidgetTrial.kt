package com.franciscoknebel.providerlimits.widgets

import android.util.Log

private const val TAG = "PLWidgetTrial"

internal enum class WidgetTrial(val event: String) {
    Tick("tick"),
    Attempt("attempt"),
    Read("read"),
    NoRead("no_read"),
    Retry("retry"),
    Single("single"),
    ListRows("list"),
    ;

    fun record() {
        if (Log.isLoggable(TAG, Log.DEBUG)) Log.d(TAG, event)
    }
}
