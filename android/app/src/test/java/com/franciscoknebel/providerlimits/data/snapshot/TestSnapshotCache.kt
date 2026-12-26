package com.franciscoknebel.providerlimits.data.snapshot

internal class TestSnapshotCache : SnapshotCache {
    var entry: Pair<SnapshotIdentity, UsageSnapshot>? = null
    var failure: Pair<SnapshotIdentity, StoredUsage>? = null
    var beforeSave: suspend () -> Unit = {}
    var beforeFailure: suspend () -> Unit = {}
    var beforeRemove: suspend () -> Unit = {}
    var beforeClear: suspend () -> Unit = {}

    override suspend fun loadState(identity: SnapshotIdentity): StoredUsage {
        if (entry?.first != identity) entry = null
        if (failure?.first != identity) failure = null
        return readState(identity)
    }

    override suspend fun readState(identity: SnapshotIdentity): StoredUsage {
        val snapshot = entry?.takeIf { it.first == identity }?.second
        val problem = failure?.takeIf { it.first == identity }?.second
        return problem?.copy(snapshot = snapshot) ?: StoredUsage(snapshot)
    }

    override suspend fun save(identity: SnapshotIdentity, snapshot: UsageSnapshot): SnapshotSaveResult {
        beforeSave()
        entry = identity to snapshot
        failure = null
        return SnapshotSaveResult.Stored
    }

    override suspend fun markFailure(identity: SnapshotIdentity, problem: SnapshotProblem, retryUntil: Long?) {
        beforeFailure()
        val previous = readState(identity)
        failure = identity to StoredUsage(problem = problem, retryUntil = retryUntil ?: previous.retryUntil)
    }

    override suspend fun removeMonitor(identity: SnapshotIdentity, id: String) {
        beforeRemove()
        val filtered = readState(identity).snapshot?.withoutMonitorIfPresent(id) ?: return
        entry = identity to filtered
    }

    override suspend fun clear() {
        beforeClear()
        entry = null
        failure = null
    }
}
