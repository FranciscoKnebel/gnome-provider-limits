package com.franciscoknebel.providerlimits.ui

import com.franciscoknebel.providerlimits.data.remote.ContractFixtures
import com.franciscoknebel.providerlimits.data.remote.FieldStatus
import com.franciscoknebel.providerlimits.data.remote.FieldValueKind
import com.franciscoknebel.providerlimits.data.remote.MonitorResponse
import org.junit.Assert.assertEquals
import org.junit.Test

class MonitorDetailFieldsTest {
    @Test
    fun thePrimaryFieldAndItsResetAreShownTogetherOnlyOnce() {
        val monitor = ContractFixtures.decode("monitor", MonitorResponse.serializer()).monitor

        assertEquals(0, monitor.detailFields(showNotApplicable = false).size)
    }

    @Test
    fun statusAndPanelOrderTakePriorityAndTwoLimitsShareOneReset() {
        val fixture = ContractFixtures.decode("monitor", MonitorResponse.serializer()).monitor
        val (limit, reset) = fixture.fields
        val remaining = limit.copy(name = "remaining", valueKind = FieldValueKind.Remaining)
        val notApplicable = limit.copy(name = "plan-only", status = FieldStatus.NotApplicable)
        val monitor = fixture.copy(
            primary = null,
            fields = listOf(notApplicable, limit, reset, remaining),
            statusFields = listOf(reset.name, remaining.name),
            panelFields = listOf(remaining.name, limit.name),
        )

        val rows = monitor.detailFields(showNotApplicable = false)
        assertEquals(listOf(remaining.name, limit.name), rows.map { it.field.name })
        assertEquals(listOf(57.5, 42.5), rows.map { it.usedPercent })
        assertEquals(listOf(limit.resetAt, null), rows.map { it.resetAt })
        assertEquals(
            listOf(remaining.name, limit.name, notApplicable.name),
            monitor.detailFields(showNotApplicable = true).map { it.field.name },
        )
    }
}
