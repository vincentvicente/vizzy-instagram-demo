<script lang="ts">
	import { onMount } from 'svelte';

	// ─── Connection state ──────────────────────────────────
	let connected = $state(false);
	let userId = $state<string | null>(null);
	let scope = $state<string | null>(null);
	let expiresAt = $state<string | null>(null);
	let connectError = $state<string | null>(null);

	// ─── Data state ────────────────────────────────────────
	let profile = $state<any>(null);
	let media = $state<any[]>([]);
	let mediaPaging = $state<{ next?: string; previous?: string }>({});
	let mediaCursors = $state<{ after?: string; before?: string }>({});
	let selectedMedia = $state<any | null>(null);
	let mediaInsights = $state<any>(null);
	let accountInsights = $state<any>(null);

	let loading = $state<string | null>(null); // which call is in-flight
	let log = $state<string[]>([]);

	function addLog(msg: string) {
		const t = new Date().toLocaleTimeString();
		log = [`[${t}] ${msg}`, ...log].slice(0, 30);
	}

	// ─── Lifecycle ─────────────────────────────────────────
	onMount(async () => {
		const params = new URLSearchParams(location.search);
		const err = params.get('connect_error');
		if (err) {
			connectError = `${err}: ${params.get('error_description') ?? ''}`;
			addLog(`connect failed: ${connectError}`);
			history.replaceState(null, '', location.pathname);
		}
		await refreshAuthState();
	});

	async function refreshAuthState() {
		const res = await fetch('/api/instagram/auth/me');
		const data = await res.json();
		connected = data.connected;
		userId = data.user_id ?? null;
		scope = data.scope ?? null;
		expiresAt = data.expires_at ?? null;
		if (connected) addLog(`connected as user_id=${userId}`);
	}

	// ─── OAuth ─────────────────────────────────────────────
	async function connect() {
		addLog('requesting authorize URL…');
		const res = await fetch('/api/instagram/auth/url');
		const data = await res.json();
		if (!data.authorize_url) {
			addLog(`failed to get authorize URL: ${JSON.stringify(data)}`);
			return;
		}
		addLog('redirecting to instagram.com…');
		location.href = data.authorize_url;
	}

	async function disconnect() {
		await fetch('/api/instagram/auth/logout', { method: 'POST' });
		connected = false;
		userId = null;
		profile = null;
		media = [];
		mediaPaging = {};
		mediaCursors = {};
		selectedMedia = null;
		mediaInsights = null;
		accountInsights = null;
		addLog('disconnected');
	}

	async function refreshToken() {
		loading = 'refresh';
		const res = await fetch('/api/instagram/auth/refresh', { method: 'POST' });
		const data = await res.json();
		loading = null;
		if (data.refreshed) {
			expiresAt = data.expires_at;
			addLog(`token refreshed, new expiry: ${data.expires_at}`);
		} else {
			addLog(`refresh failed: ${JSON.stringify(data)}`);
		}
	}

	// ─── Data fetches ──────────────────────────────────────
	async function fetchProfile() {
		loading = 'profile';
		addLog('GET /api/instagram/my/profile');
		const res = await fetch('/api/instagram/my/profile');
		profile = await res.json();
		loading = null;
	}

	async function fetchMedia(direction: 'first' | 'next' | 'prev' = 'first') {
		loading = 'media';
		let url = '/api/instagram/my/media?limit=12';
		if (direction === 'next' && mediaCursors.after) url += `&after=${encodeURIComponent(mediaCursors.after)}`;
		if (direction === 'prev' && mediaCursors.before) url += `&before=${encodeURIComponent(mediaCursors.before)}`;
		addLog(`GET ${url}`);
		const res = await fetch(url);
		const data = await res.json();
		if (Array.isArray(data?.data)) {
			media = data.data;
			mediaPaging = data.paging ?? {};
			mediaCursors = data.paging?.cursors ?? {};
		} else {
			media = [];
			mediaPaging = {};
			mediaCursors = {};
			addLog(`unexpected media response: ${JSON.stringify(data).slice(0, 200)}`);
		}
		loading = null;
	}

	async function fetchMediaInsights(m: any) {
		selectedMedia = m;
		mediaInsights = null;
		loading = 'media-insights';
		const url = `/api/instagram/my/media/${m.id}/insights?media_type=${encodeURIComponent(m.media_type ?? 'IMAGE')}`;
		addLog(`GET ${url}`);
		const res = await fetch(url);
		mediaInsights = await res.json();
		loading = null;
	}

	async function fetchAccountInsights() {
		loading = 'account-insights';
		addLog('GET /api/instagram/my/insights?days=28');
		const res = await fetch('/api/instagram/my/insights?days=28');
		accountInsights = await res.json();
		loading = null;
	}

	function fmtCount(n: number | undefined): string {
		if (n == null) return '—';
		if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
		if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
		return String(n);
	}

	function fmtDate(iso: string | undefined): string {
		if (!iso) return '';
		return new Date(iso).toLocaleDateString();
	}
</script>

<svelte:head>
	<title>Vizzy × Instagram</title>
</svelte:head>

<main>
	<header>
		<h1>Vizzy × Instagram</h1>
		<p class="subtitle">
			Direct integration with the Instagram API (Instagram Login flow) for
			long-term monitoring of signed creator content. Development mode +
			Tester role until app review; tokens live in an encrypted HttpOnly
			cookie.
		</p>
	</header>

	<!-- 1. Connect -->
	<section>
		<h2>1. Connect</h2>
		{#if !connected}
			<div class="row">
				<button class="primary" onclick={connect}>Connect Instagram</button>
				{#if connectError}
					<span class="error">{connectError}</span>
				{/if}
			</div>
			<p class="muted">
				Only IG <strong>Business</strong> or <strong>Creator</strong> accounts
				added as <em>Instagram Tester</em> in the Meta Developer app can complete
				this flow.
			</p>
		{:else}
			<div class="connected-row">
				<div>
					<strong>Connected.</strong>
					<span class="muted">user_id <code>{userId}</code></span>
				</div>
				<div class="muted">
					scope: <code>{scope || '(empty)'}</code><br />
					long-lived token expires: <code>{expiresAt}</code>
				</div>
				<div class="row">
					<button onclick={refreshToken} disabled={loading === 'refresh'}>
						{loading === 'refresh' ? 'refreshing…' : 'Refresh token'}
					</button>
					<button class="link" onclick={disconnect}>Disconnect</button>
				</div>
			</div>
		{/if}
	</section>

	{#if connected}
		<!-- 2. Profile -->
		<section>
			<h2>2. Account info</h2>
			<button onclick={fetchProfile} disabled={loading === 'profile'}>
				{loading === 'profile' ? 'loading…' : 'Fetch profile'}
			</button>

			{#if profile?.username}
				<div class="user-card">
					{#if profile.profile_picture_url}
						<img src={profile.profile_picture_url} alt="avatar" class="avatar" />
					{/if}
					<div class="user-meta">
						<div class="user-name">
							<strong>{profile.name ?? profile.username}</strong>
							<span class="muted">@{profile.username}</span>
							{#if profile.account_type}
								<span class="badge">{profile.account_type}</span>
							{/if}
						</div>
						{#if profile.biography}
							<p class="bio">{profile.biography}</p>
						{/if}
						{#if profile.website}
							<a class="website" href={profile.website} target="_blank" rel="noopener"
								>{profile.website}</a
							>
						{/if}
						<div class="stats">
							<span><strong>{fmtCount(profile.followers_count)}</strong> followers</span>
							<span><strong>{fmtCount(profile.follows_count)}</strong> following</span>
							<span><strong>{fmtCount(profile.media_count)}</strong> media</span>
						</div>
					</div>
				</div>
				<details>
					<summary>raw JSON</summary>
					<pre class="json">{JSON.stringify(profile, null, 2)}</pre>
				</details>
			{:else if profile}
				<pre class="json">{JSON.stringify(profile, null, 2)}</pre>
			{/if}
		</section>

		<!-- 3. Media list -->
		<section>
			<h2>3. Media list</h2>
			<div class="row">
				<button onclick={() => fetchMedia('first')} disabled={loading === 'media'}>
					{loading === 'media' ? 'loading…' : 'Fetch media'}
				</button>
				{#if mediaCursors.before}
					<button onclick={() => fetchMedia('prev')} disabled={loading === 'media'}>← Prev</button>
				{/if}
				{#if mediaPaging.next}
					<button onclick={() => fetchMedia('next')} disabled={loading === 'media'}>Next →</button>
				{/if}
			</div>

			{#if media.length > 0}
				<ul class="media-grid">
					{#each media as m}
						<li>
							<button
								class="media-card"
								class:selected={selectedMedia?.id === m.id}
								onclick={() => fetchMediaInsights(m)}
							>
								{#if m.thumbnail_url || m.media_url}
									<img
										src={m.thumbnail_url ?? m.media_url}
										alt="thumb"
										class="thumb"
									/>
								{:else}
									<div class="thumb placeholder">{m.media_type}</div>
								{/if}
								<div class="media-meta">
									<div class="media-caption">{m.caption ?? '(no caption)'}</div>
									<div class="media-stats">
										<span>♥ {fmtCount(m.like_count)}</span>
										<span>💬 {fmtCount(m.comments_count)}</span>
									</div>
									<div class="media-date">
										{m.media_type} · {fmtDate(m.timestamp)}
									</div>
								</div>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<!-- 4. Media insights -->
		{#if selectedMedia}
			<section>
				<h2>4. Media insights</h2>
				<p class="muted">
					Insights for media <code>{selectedMedia.id}</code> ({selectedMedia.media_type}).
					Open the permalink:
					<a href={selectedMedia.permalink} target="_blank" rel="noopener"
						>{selectedMedia.permalink}</a
					>
				</p>
				{#if loading === 'media-insights'}
					<p class="muted">loading…</p>
				{:else if mediaInsights?.data}
					<table class="insights">
						<thead><tr><th>metric</th><th>value</th></tr></thead>
						<tbody>
							{#each mediaInsights.data as row}
								<tr>
									<td><code>{row.name}</code></td>
									<td>{row.values?.[0]?.value ?? '—'}</td>
								</tr>
							{/each}
						</tbody>
					</table>
					<details>
						<summary>raw JSON</summary>
						<pre class="json">{JSON.stringify(mediaInsights, null, 2)}</pre>
					</details>
				{:else if mediaInsights}
					<pre class="json">{JSON.stringify(mediaInsights, null, 2)}</pre>
				{/if}
			</section>
		{/if}

		<!-- 5. Account insights -->
		<section>
			<h2>5. Account insights (last 28 days)</h2>
			<button onclick={fetchAccountInsights} disabled={loading === 'account-insights'}>
				{loading === 'account-insights' ? 'loading…' : 'Fetch account insights'}
			</button>

			{#if accountInsights?.data}
				<table class="insights">
					<thead><tr><th>metric</th><th>total (28d)</th></tr></thead>
					<tbody>
						{#each accountInsights.data as row}
							<tr>
								<td><code>{row.name}</code></td>
								<td>{row.total_value?.value ?? row.values?.[0]?.value ?? '—'}</td>
							</tr>
						{/each}
					</tbody>
				</table>
				<details>
					<summary>raw JSON</summary>
					<pre class="json">{JSON.stringify(accountInsights, null, 2)}</pre>
				</details>
			{:else if accountInsights}
				<pre class="json">{JSON.stringify(accountInsights, null, 2)}</pre>
			{/if}
		</section>
	{/if}

	<section>
		<h2>Event log</h2>
		<pre class="log">{log.join('\n') || '(nothing yet)'}</pre>
	</section>
</main>

<style>
	:global(body) {
		margin: 0;
		background: #f7f7f8;
		font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
		color: #1a1a1a;
	}
	main {
		max-width: 960px;
		margin: 0 auto;
		padding: 32px 20px 80px;
	}
	header {
		border-bottom: 1px solid #e0e0e2;
		padding-bottom: 16px;
		margin-bottom: 24px;
	}
	h1 {
		margin: 0 0 4px;
		font-size: 22px;
	}
	h2 {
		font-size: 15px;
		margin: 24px 0 10px;
		color: #444;
	}
	.subtitle {
		font-size: 13px;
		color: #666;
		margin: 0;
	}
	section {
		margin-bottom: 22px;
	}

	.row {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
		align-items: center;
	}
	.connected-row {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 13px;
	}

	button {
		font-size: 13px;
		padding: 6px 12px;
		border: 1px solid #d0d0d4;
		background: white;
		border-radius: 6px;
		cursor: pointer;
	}
	button:hover:not(:disabled) {
		background: #f0f0f3;
	}
	button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	button.primary {
		background: linear-gradient(45deg, #f09433, #e6683c 25%, #dc2743 50%, #cc2366 75%, #bc1888);
		color: white;
		border: none;
		padding: 10px 18px;
		font-weight: 500;
		font-size: 14px;
	}
	button.primary:hover:not(:disabled) {
		filter: brightness(1.05);
	}
	button.link {
		background: transparent;
		border: none;
		color: #0b6fcc;
		text-decoration: underline;
		cursor: pointer;
		padding: 0;
		font-size: 13px;
	}

	code {
		background: #ececef;
		padding: 2px 6px;
		border-radius: 3px;
		font-size: 11px;
	}
	.muted {
		color: #888;
		font-size: 13px;
	}
	.error {
		color: #c0392b;
		font-size: 13px;
	}

	.user-card {
		display: flex;
		gap: 16px;
		background: white;
		border: 1px solid #e0e0e2;
		border-radius: 8px;
		padding: 14px;
		margin-top: 12px;
	}
	.avatar {
		width: 72px;
		height: 72px;
		border-radius: 50%;
		object-fit: cover;
	}
	.user-meta {
		flex: 1;
	}
	.user-name {
		display: flex;
		gap: 8px;
		align-items: center;
		flex-wrap: wrap;
	}
	.badge {
		background: #444;
		color: white;
		font-size: 10px;
		padding: 1px 6px;
		border-radius: 10px;
		text-transform: lowercase;
	}
	.bio {
		font-size: 13px;
		color: #444;
		margin: 4px 0;
		white-space: pre-wrap;
	}
	.website {
		font-size: 12px;
		color: #0b6fcc;
	}
	.stats {
		display: flex;
		gap: 16px;
		margin-top: 8px;
		font-size: 13px;
		flex-wrap: wrap;
	}

	.media-grid {
		list-style: none;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
		gap: 12px;
		margin-top: 12px;
	}
	.media-grid li {
		padding: 0;
	}
	.media-card {
		width: 100%;
		background: white;
		border: 1px solid #e0e0e2;
		border-radius: 8px;
		padding: 0;
		overflow: hidden;
		text-align: left;
		cursor: pointer;
		display: flex;
		flex-direction: column;
	}
	.media-card:hover {
		border-color: #b0b0b6;
	}
	.media-card.selected {
		border-color: #dc2743;
		box-shadow: 0 0 0 2px rgba(220, 39, 67, 0.15);
	}
	.thumb {
		width: 100%;
		aspect-ratio: 1 / 1;
		object-fit: cover;
		background: #ccc;
	}
	.thumb.placeholder {
		display: flex;
		align-items: center;
		justify-content: center;
		color: #666;
		font-size: 12px;
	}
	.media-meta {
		padding: 8px 10px 10px;
	}
	.media-caption {
		font-size: 12px;
		font-weight: 500;
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		line-clamp: 2;
	}
	.media-stats {
		display: flex;
		gap: 8px;
		margin-top: 6px;
		font-size: 11px;
		color: #666;
	}
	.media-date {
		font-size: 10px;
		color: #999;
		margin-top: 4px;
		text-transform: lowercase;
	}

	table.insights {
		margin-top: 10px;
		border-collapse: collapse;
		width: 100%;
		max-width: 480px;
		font-size: 13px;
		background: white;
		border: 1px solid #e0e0e2;
		border-radius: 6px;
		overflow: hidden;
	}
	table.insights th,
	table.insights td {
		padding: 6px 12px;
		text-align: left;
		border-bottom: 1px solid #ececef;
	}
	table.insights th {
		background: #f4f4f6;
		font-weight: 500;
		color: #555;
	}
	table.insights tr:last-child td {
		border-bottom: none;
	}

	details {
		margin-top: 8px;
		background: white;
		border: 1px solid #e0e0e2;
		border-radius: 6px;
		padding: 8px 12px;
	}
	details summary {
		cursor: pointer;
		font-size: 12px;
		color: #555;
	}
	.json {
		background: #1f1f24;
		color: #e6e6e9;
		padding: 14px;
		border-radius: 8px;
		overflow-x: auto;
		font-size: 12px;
		line-height: 1.45;
		max-height: 500px;
		overflow-y: auto;
	}
	.log {
		background: #f0f0f3;
		padding: 12px;
		border-radius: 6px;
		font-size: 11px;
		line-height: 1.6;
		max-height: 200px;
		overflow-y: auto;
		margin: 0;
	}
</style>
