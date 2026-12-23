package com.franciscoknebel.providerlimits.ui

import com.franciscoknebel.providerlimits.data.remote.FieldCategory
import com.franciscoknebel.providerlimits.data.remote.FieldStatus
import com.franciscoknebel.providerlimits.data.remote.FieldType
import com.franciscoknebel.providerlimits.data.remote.FieldValue
import com.franciscoknebel.providerlimits.data.remote.FieldValueKind
import com.franciscoknebel.providerlimits.data.remote.MonitorDetail
import com.franciscoknebel.providerlimits.data.remote.PrimaryField
import com.franciscoknebel.providerlimits.data.remote.SnapshotField

internal data class MonitorDetailField(val field: SnapshotField, val usedPercent: Double?, val resetAt: Long?)

internal fun PrimaryField?.usable(): PrimaryField? =
    this?.takeIf { it.status == FieldStatus.Ok && it.usedPercent.isFinite() }

internal fun MonitorDetail.detailFields(showNotApplicable: Boolean): List<MonitorDetailField> {
    val fieldsByName = fields.associateBy { it.name }
    val primary = primary.usable()
    val shownResets = mutableSetOf<String>()
    if (primary?.resetAt != null) fieldsByName[primary.field]?.resetField?.let(shownResets::add)

    val visible = (statusFields + panelFields + fields.map { it.name }).distinct()
        .mapNotNull(fieldsByName::get)
        .filter { it.name != primary?.field && (showNotApplicable || it.status != FieldStatus.NotApplicable) }
        .map { field ->
            val used = field.limitUsedPercent()
            val resetAt = if (used != null && field.resetAt != null &&
                (field.resetField == null || shownResets.add(field.resetField))
            ) field.resetAt else null
            MonitorDetailField(field, used, resetAt)
        }
    return visible.filterNot { it.field.type == FieldType.Timestamp && it.field.name in shownResets }
}

private fun SnapshotField.limitUsedPercent(): Double? {
    if (category != FieldCategory.Limit || type != FieldType.Percent || status != FieldStatus.Ok) {
        return null
    }
    val percent = (value as? FieldValue.Number)?.value?.takeIf(Double::isFinite) ?: return null
    return if (valueKind == FieldValueKind.Remaining) 100 - percent else percent
}
