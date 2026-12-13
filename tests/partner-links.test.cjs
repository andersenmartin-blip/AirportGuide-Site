const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const script = readFileSync(require('node:path').join(__dirname, '../assets/partner-links.js'), 'utf8');

function boot({ gtag, cards = [], anchors = [], airport = 'DXB' } = {}) {
    const handlers = {};
    let intersection;
    const window = { gtag };
    const document = {
        body: { dataset: { arrivalAirport: airport } },
        querySelectorAll: selector => selector === 'a[data-provider]' ? anchors : cards,
        addEventListener: (name, handler) => { handlers[name] = handler; }
    };
    class IntersectionObserver {
        constructor(callback) { intersection = callback; }
        observe() {}
        disconnect() {}
    }
    runInNewContext(script, { window, document, URL, IntersectionObserver });
    return { api: window.AirportGuidePartners, handlers, intersect: entries => intersection(entries) };
}

test('existing publisher attribution is preserved', () => {
    const { api } = boot();
    for (const provider of ['airalo', 'kiwitaxi', 'airhelp']) {
        const result = api.resolve(provider);
        assert.equal(result.url, api.links[provider]);
        assert.equal(result.affiliate, true);
    }
    assert.equal(new URL(api.resolve('airhelp').url).searchParams.get('a_aid'), '69d37834e54fa');
});

test('an unconfigured tour link is useful but never reported as commissionable', () => {
    const { api } = boot();
    const result = api.resolve('viator', 'São Paulo & coast');
    assert.equal(result.affiliate, false);
    const url = new URL(result.url);
    assert.equal(url.hostname, 'www.viator.com');
    assert.equal(url.searchParams.get('text'), 'São Paulo & coast');
    assert.equal(url.searchParams.has('pid'), false);
});

test('a future Viator link retains partner parameters when its city changes', () => {
    const { api } = boot();
    // Synthetic test fixture only, never used as a live publisher ID.
    const configured = { viator: 'https://www.viator.com/searchResults/all?pid=TEST-PUBLISHER&mcid=TEST-MCID&medium=link&campaign=guide' };
    const result = api.resolve('viator', 'Dubai', configured);
    const url = new URL(result.url);
    assert.equal(result.affiliate, true);
    assert.equal(url.searchParams.get('pid'), 'TEST-PUBLISHER');
    assert.equal(url.searchParams.get('mcid'), 'TEST-MCID');
    assert.equal(url.searchParams.get('medium'), 'link');
    assert.equal(url.searchParams.get('campaign'), 'guide');
    assert.equal(url.searchParams.get('text'), 'Dubai');
});

test('invalid partner configuration cannot send a visitor to an unsafe scheme', () => {
    const { api } = boot();
    assert.equal(api.resolve('airalo', '', { airalo: 'javascript:alert(1)' }), null);
    assert.equal(api.resolve('viator', 'Dubai', { viator: 'https://unrelated.invalid/' }).affiliate, false);
});

test('organic clicks and affiliate clicks are distinct, including middle clicks', () => {
    const events = [];
    const { handlers } = boot({ gtag: (...event) => events.push(event) });
    const link = { dataset: { provider: 'viator', affiliate: 'false', placement: 'flight_result' }, hasAttribute: () => false };
    const target = { closest: () => link };
    handlers.click({ type: 'click', target });
    assert.equal(events[0][1], 'outbound_click');
    assert.equal(events.length, 1);
    link.dataset.provider = 'airalo';
    link.dataset.affiliate = 'true';
    handlers.auxclick({ type: 'auxclick', button: 1, target });
    assert.equal(events[1][1], 'affiliate_click');
    assert.equal(events[1][2].arrival_airport, 'DXB');
    assert.equal(events[2][1], 'click_esim');
    const count = events.length;
    handlers.auxclick({ type: 'auxclick', button: 2, target });
    assert.equal(events.length, count);
    assert.equal('flight_number' in events[1][2], false);
});

test('only sufficiently visible offers count once per result', () => {
    const events = [];
    const link = { dataset: { provider: 'airalo', placement: 'dubai_guide', affiliate: 'true' } };
    const card = { querySelector: () => link };
    const { api, intersect } = boot({ gtag: (...event) => events.push(event), cards: [card] });
    intersect([{ target: card, isIntersecting: false, intersectionRatio: 0 }]);
    intersect([{ target: card, isIntersecting: true, intersectionRatio: 0.2 }]);
    assert.equal(events.length, 0);
    intersect([{ target: card, isIntersecting: true, intersectionRatio: 0.8 }]);
    intersect([{ target: card, isIntersecting: true, intersectionRatio: 0.8 }]);
    assert.equal(events.length, 1);
    assert.equal(events[0][1], 'offer_impression');
    api.refresh({ airport: 'ORD' });
    intersect([{ target: card, isIntersecting: true, intersectionRatio: 0.8 }]);
    assert.equal(events.length, 2);
    assert.equal(events[1][2].arrival_airport, 'ORD');
});

test('an unavailable analytics service cannot break link handling', () => {
    const { handlers } = boot({ gtag: () => { throw new Error('blocked'); } });
    const link = { dataset: { provider: 'airalo', affiliate: 'true' }, hasAttribute: () => false };
    assert.doesNotThrow(() => handlers.click({ type: 'click', target: { closest: () => link } }));
});

test('context markers distinguish Dubai guide clicks from flight result clicks', () => {
    const { api } = boot();
    const guide = { airport: 'DXB', placement: 'dubai_guide', campaign: 'dubai_arrivals_test' };
    const result = { airport: 'DXB', placement: 'flight_result', campaign: 'dubai_arrivals_test' };
    const airalo = new URL(api.resolve('airalo', '', api.links, guide).url);
    const taxi = new URL(api.resolve('kiwitaxi', '', api.links, guide).url);
    assert.equal(airalo.pathname, '/2RKYkg');
    assert.equal(taxi.pathname, '/dUq07Ia1');
    assert.equal(airalo.searchParams.get('subId1'), 'ag_dubai_guide_dxb_dubai_test');
    assert.equal(taxi.searchParams.get('sub_id'), 'ag_dubai_guide_dxb_dubai_test');
    assert.notEqual(api.subId(guide), api.subId(result));
});

test('campaign markers never include arbitrary URL values or visitor identifiers', () => {
    const { api } = boot();
    assert.equal(api.subId({ airport: 'PRIVATE', placement: 'passenger@example.com', campaign: 'PRIVATE-BOOKING' }), 'ag_site_general_other');
});

test('replacement publisher links are accepted without hardcoding an old publisher path', () => {
    const { api } = boot();
    const link = api.resolve('airalo', '', { airalo: 'https://airalo.pxf.io/NEW-PUBLISHER?existing=keep' }, { airport: 'DXB', placement: 'dubai_guide' });
    const url = new URL(link.url);
    assert.equal(link.affiliate, true);
    assert.equal(url.pathname, '/NEW-PUBLISHER');
    assert.equal(url.searchParams.get('existing'), 'keep');
    assert.equal(url.searchParams.get('subId1'), 'ag_dubai_guide_dxb_other');
    assert.equal(api.resolve('airalo', '', { airalo: 'https://unrelated.invalid/' }), null);
});

test('the Dubai guide renders the owner-generated DXB transfer link with its tracking marker', () => {
    const link = { dataset: { provider: 'kiwitaxi', placement: 'dubai_guide' } };
    boot({ anchors: [link] });
    const url = new URL(link.href);
    assert.equal(url.origin + url.pathname, 'https://kiwitaxi.tpo.mx/RyxrAcPa');
    assert.equal(url.searchParams.get('sub_id'), 'ag_dubai_guide_dxb_other');
    assert.equal(link.dataset.affiliate, 'true');
    assert.equal(link.rel, 'noopener sponsored');
});

test('the flight result selects the DXB link only for Dubai International arrivals', () => {
    const link = { dataset: { provider: 'kiwitaxi', placement: 'flight_result' } };
    const { api } = boot({ airport: 'MAD', anchors: [link] });
    assert.equal(new URL(link.href).pathname, '/dUq07Ia1');
    api.refresh({ airport: 'DXB' });
    assert.equal(new URL(link.href).pathname, '/RyxrAcPa');
    assert.equal(new URL(link.href).searchParams.get('sub_id'), 'ag_flight_result_dxb_other');
    api.refresh({ airport: 'DWC' });
    assert.equal(new URL(link.href).pathname, '/dUq07Ia1');
});

test('the UAE Airalo partner link renders for Dubai with attribution and resets for other countries', () => {
    const link = { dataset: { provider: 'airalo', placement: 'dubai_guide' } };
    const { api } = boot({ anchors: [link] });
    let url = new URL(link.href);
    assert.equal(url.origin + url.pathname, 'https://airalo.pxf.io/KB66v9');
    assert.equal(url.searchParams.get('subId1'), 'ag_dubai_guide_dxb_other');
    assert.equal(link.dataset.affiliate, 'true');
    api.refresh({ airport: 'MAD' });
    assert.equal(new URL(link.href).pathname, '/2RKYkg');
    link.dataset.placement = 'flight_result';
    api.refresh({ airport: 'DXB' });
    url = new URL(link.href);
    assert.equal(url.pathname, '/KB66v9');
    assert.equal(url.searchParams.get('subId1'), 'ag_flight_result_dxb_other');
});

test('all destination airport guides resolve exact verified deep links with guide-specific SubIDs', () => {
    for (const [airport, placement, expectedAiraloPath, expectedKiwiPath, expectedSub] of [
        ['DXB', 'dubai_guide', '/KB66v9', '/RyxrAcPa', 'ag_dubai_guide_dxb_other'],
        ['JFK', 'jfk_guide', '/Jknr97', '/1hDpZYlL', 'ag_jfk_guide_jfk_other'],
        ['BKK', 'bangkok_guide', '/B5gXNW', '/yBxchSrN', 'ag_bangkok_guide_bkk_other'],
        ['HND', 'tokyo_guide', '/0GqJgE', '/61dw32HB', 'ag_tokyo_guide_hnd_other'],
        ['NRT', 'tokyo_guide', '/0GqJgE', '/jxcdlcjr', 'ag_tokyo_guide_nrt_other'],
        ['TYO', 'tokyo_guide', '/0GqJgE', '/tjgnYPpx', 'ag_tokyo_guide_tyo_other'],
        ['IST', 'istanbul_guide', '/n4M1q9', '/Rz0XEDHl', 'ag_istanbul_guide_ist_other'],
        ['SAW', 'istanbul_guide', '/n4M1q9', '/AucFbVx4', 'ag_istanbul_guide_saw_other'],
        ['CUN', 'cancun_guide', '/GbWjP9', '/egoulI9f', 'ag_cancun_guide_cun_other'],
        ['RAK', 'marrakech_guide', '/Jknre7', '/48Erupjb', 'ag_marrakech_guide_rak_other'],
        ['AYT', 'antalya_guide', '/n4M1q9', '/PIKhZZGL', 'ag_antalya_guide_ayt_other'],
        ['DPS', 'bali_guide', '/2RKYkg', '/dUq07Ia1', 'ag_bali_guide_dps_other'],
        ['HKT', 'phuket_guide', '/B5gXNW', '/dUq07Ia1', 'ag_phuket_guide_hkt_other'],
        ['LAX', 'lax_guide', '/Jknr97', '/dUq07Ia1', 'ag_lax_guide_lax_other'],
        ['HRG', 'hurghada_guide', '/2RKYkg', '/dUq07Ia1', 'ag_hurghada_guide_hrg_other'],
        ['PUJ', 'punta_cana_guide', '/2RKYkg', '/dUq07Ia1', 'ag_punta_cana_guide_puj_other'],
        ['SSH', 'sharm_guide', '/2RKYkg', '/dUq07Ia1', 'ag_sharm_guide_ssh_other'],
        ['TFS', 'tenerife_guide', '/2RKYkg', '/dUq07Ia1', 'ag_tenerife_guide_tfs_other'],
        ['AGP', 'malaga_guide', '/2RKYkg', '/dUq07Ia1', 'ag_malaga_guide_agp_other'],
        ['', 'guides_hub', '/2RKYkg', '/dUq07Ia1', 'ag_guides_hub_general_other'],
        ['MAD', 'flight_result', '/2RKYkg', '/dUq07Ia1', 'ag_flight_result_mad_other']
    ]) {
        const airalo = { dataset: { provider: 'airalo', placement } };
        const kiwitaxi = { dataset: { provider: 'kiwitaxi', placement } };
        boot({ airport, anchors: [airalo, kiwitaxi] });
        const aUrl = new URL(airalo.href);
        const kUrl = new URL(kiwitaxi.href);
        assert.equal(aUrl.origin + aUrl.pathname, `https://airalo.pxf.io${expectedAiraloPath}`);
        assert.equal(aUrl.searchParams.get('subId1'), expectedSub);
        assert.equal(airalo.rel, 'noopener sponsored');
        assert.equal(kUrl.origin + kUrl.pathname, `https://kiwitaxi.tpo.mx${expectedKiwiPath}`);
        assert.equal(kUrl.searchParams.get('sub_id'), expectedSub);
        assert.equal(kiwitaxi.rel, 'noopener sponsored');
    }
});

test('destination_guide_click reports specific guide slug or defaults cleanly to dubai', () => {
    const events = [];
    const { handlers } = boot({ gtag: (...event) => events.push(event) });
    const jfkGuideLink = { dataset: { guide: 'jfk', placement: 'search' }, hasAttribute: name => name === 'data-guide-link' };
    handlers.click({ type: 'click', target: { closest: () => jfkGuideLink } });
    assert.equal(events[0][1], 'destination_guide_click');
    assert.equal(events[0][2].guide, 'jfk');
    assert.equal(events[0][2].placement, 'search');

    const legacyLink = { dataset: { placement: 'footer' }, hasAttribute: name => name === 'data-guide-link' };
    handlers.click({ type: 'click', target: { closest: () => legacyLink } });
    assert.equal(events[1][2].guide, 'dubai');
    assert.equal(events[1][2].placement, 'footer');
});
