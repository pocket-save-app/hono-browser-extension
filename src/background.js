let pocketId = null
let claimSecret = null

const apiHost = 'https://api.myhono.com'

async function getPocketId() {
	if (!pocketId) {
		const [kv, local] = await Promise.all([chrome.storage.sync.get('distinct_id'), chrome.storage.local.get(['claim_secret', 'session_bootstrapped'])])
		claimSecret = local.claim_secret || null

		if (kv.distinct_id) {
			pocketId = kv.distinct_id
		} else {
			pocketId = crypto.randomUUID()
			chrome.storage.sync.set({ distinct_id: pocketId })
		}
	}

	const local = await chrome.storage.local.get('session_bootstrapped')
	if (!claimSecret && !local.session_bootstrapped) {
		try {
			const response = await fetch(`${apiHost}/pocket-sessions`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-platform': 'chrome_extension', 'x-version': '1.13.0' },
				body: JSON.stringify({ access_mode: 'link_contribute', legacy_id: pocketId }),
			})
			if (response.ok) {
				const session = await response.json()
				pocketId = session.public_id || pocketId
				claimSecret = session.claim_secret || null
				await chrome.storage.sync.set({ distinct_id: pocketId })
				await chrome.storage.local.set(claimSecret ? { claim_secret: claimSecret, session_bootstrapped: true } : { session_bootstrapped: true })
			}
		} catch { /* legacy API remains usable during rollout */ }
	}

	return pocketId
}

async function getPocketWebUrl() {
	const id = await getPocketId()
	if (claimSecret) {
		try {
			const response = await fetch(`${apiHost}/pockets/${id}/handoffs`, {
				method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ claim_secret: claimSecret }),
			})
			if (response.ok) return (await response.json()).web_url
		} catch { /* fall through to public view */ }
	}
	return `https://myhono.com/set-pocket/${id}`
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
	if (typeof message === 'string' && message === 'get-pocket-id') {
		getPocketId().then(sendResponse)
	} else if (typeof message === 'string' && message === 'get-pocket-web-url') {
		getPocketWebUrl().then(sendResponse)
	}

	return true
});

chrome.runtime.onInstalled.addListener((details) => {
	// disable extension action
	chrome.action.disable();

	// enable extension action on valid domains
	chrome.declarativeContent.onPageChanged.removeRules(undefined, () => {

		// rules: tabs with valid domains
		const rules = [{
			conditions: [
				new chrome.declarativeContent.PageStateMatcher({
					pageUrl: {schemes: ['http', 'https']},
				})
			],
			actions: [new chrome.declarativeContent.ShowAction()],
		}];

		chrome.declarativeContent.onPageChanged.addRules(rules);
	});

	chrome.contextMenus.create({
		id: 'snapshot-link',
		title: 'Save in Hono',
		contexts: ['link', 'page']
	});
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
	if (info.menuItemId === 'snapshot-link') {
		getPocketId().then(async (pocketId) => {
			fetch(`${apiHost}/pockets/${pocketId}/save-url`, {
				method: 'POST',
				body: JSON.stringify({ url: info.linkUrl }),
				headers: {
					'content-type': 'application/json',
					'x-platform': 'chrome_extension',
					'x-version': '1.13.0',
				},
			})
	
			chrome.tabs.create({ url: await getPocketWebUrl() });
		})
	}
});
