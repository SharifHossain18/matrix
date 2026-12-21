document.addEventListener('DOMContentLoaded', () => {
    const metersContainer = document.getElementById('meters-container');
    const refreshBtn = document.getElementById('refresh-btn');

    document.body.classList.add('loading');

    function isOnline() {
        return navigator.onLine;
    }

    function updateOnlineStatus() {
        const badge = document.getElementById('status-badge');
        const text = document.getElementById('status-text');
        if (!isOnline()) {
            badge.className = 'status-badge offline';
            text.textContent = 'Offline';
        } else {
            badge.className = 'status-badge active';
            text.textContent = 'Live';
        }
    }

    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);

    function cacheData(key, data) {
        const entry = {
            data: data,
            timestamp: new Date().toISOString()
        };
        localStorage.setItem(key, JSON.stringify(entry));
    }

    function getCachedData(key) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return null;
            return JSON.parse(raw);
        } catch {
            return null;
        }
    }

    function getRelativeTime(date) {
        const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
        const daysDifference = Math.round((date - new Date()) / (1000 * 60 * 60 * 24));
        const hoursDifference = Math.round((date - new Date()) / (1000 * 60 * 60));
        const minutesDifference = Math.round((date - new Date()) / (1000 * 60));

        if (Math.abs(minutesDifference) < 60) {
            if (minutesDifference === 0) return 'Just now';
            return rtf.format(minutesDifference, 'minute');
        } else if (Math.abs(hoursDifference) < 24) {
            return rtf.format(hoursDifference, 'hour');
        } else {
            return rtf.format(daysDifference, 'day');
        }
    }

    let latestBalances = [];
    let latestServerBalances = [];
    let latestHistory = {};

    function mergeBalancesWithManual(serverData) {
        const manual = getCachedData('dpdc_manual_override');
        const list = Array.isArray(serverData) ? serverData : (serverData ? [serverData] : []);
        if (!manual || !manual.data || !manual.timestamp) return list;

        const manualTime = new Date(manual.timestamp).getTime();
        return list.map(item => {
            const meter = String(item.meterNumber);
            const serverTime = new Date(item.lastUpdated).getTime();
            const overrideVal = manual.data[meter];
            if (typeof overrideVal === 'number' && !Number.isNaN(overrideVal) && (!serverTime || manualTime >= serverTime)) {
                return {
                    ...item,
                    balanceRemaining: overrideVal,
                    lastUpdated: manual.timestamp,
                    stale: false,
                    manual: true
                };
            }
            return item;
        });
    }

    function mergeHistoryWithManual(serverHistory) {
        const out = {};
        Object.keys(serverHistory || {}).forEach(m => {
            out[m] = Array.isArray(serverHistory[m]) ? [...serverHistory[m]] : [];
        });
        const manualHist = getCachedData('dpdc_manual_history');
        if (manualHist && manualHist.data) {
            Object.keys(manualHist.data).forEach(m => {
                if (!out[m]) out[m] = [];
                const extra = manualHist.data[m] || [];
                out[m] = [...out[m], ...extra].slice(-48);
            });
        }
        return out;
    }

    async function fetchBalance(showCachedFirst = true) {
        try {
            refreshBtn.classList.add('spinning');

            if (showCachedFirst) {
                const cached = getCachedData('dpdc_balance_cache');
                if (cached) {
                    updateUI(mergeBalancesWithManual(cached.data), true);
                }
            }

            const response = await fetch('api/balance.json?t=' + new Date().getTime());

            if (!response.ok) {
                throw new Error('Network response was not ok');
            }

            const data = await response.json();
            latestServerBalances = Array.isArray(data) ? data : (data ? [data] : []);
            cacheData('dpdc_balance_cache', data);
            updateUI(mergeBalancesWithManual(data), false);
        } catch (error) {
            console.error('Error fetching balance:', error);
            const cached = getCachedData('dpdc_balance_cache');
            if (cached && !document.querySelector('.balance-card')) {
                updateUI(mergeBalancesWithManual(cached.data), true);
            } else if (!cached) {
                metersContainer.innerHTML = '<p style="text-align:center; color: #ef4444;">Offline. No cached data available.</p>';
            }
        } finally {
            setTimeout(() => {
                refreshBtn.classList.remove('spinning');
                document.body.classList.remove('loading');
            }, 500);
        }

        fetchLocation();
        fetchHistory();
    }

    function updateUI(dataArray, isCached = false) {
        if (!isCached && !(dataArray || []).some(d => d && d.manual)) {
            cacheData('dpdc_balance_cache', dataArray);
        }

        metersContainer.innerHTML = '';

        if (!Array.isArray(dataArray)) {
            dataArray = dataArray ? [dataArray] : [];
        }
        latestBalances = dataArray;

        if (dataArray.length === 0) {
            metersContainer.innerHTML = `
                <div class="balance-card glass">
                    <div style="width: 100%; display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
                        <p class="card-label">DPDC Meters</p>
                        <div class="status-badge offline">
                            <span class="pulse"></span>
                            <span>Unavailable</span>
                        </div>
                    </div>
                    <p style="color: var(--text-secondary); font-size: 0.9rem; text-align: center;">No DPDC meter readings available yet.</p>
                </div>
            `;
            updateOnlineStatus();
            return;
        }

        dataArray.forEach(data => {
            const isManual = Boolean(data.manual);
            const isStale = Boolean(data.stale);
            const isActive = (data.connectionStatus || '').toLowerCase() === 'active';
            const statusClass = isStale ? 'warning' : (isActive ? 'active' : 'offline');
            const statusText = isManual ? 'Saved' : (isStale ? 'Last Cached' : (isActive ? 'Active' : (data.connectionStatus || 'Unknown')));

            const lastUpdated = new Date(data.lastUpdated);
            const timeAgo = isNaN(lastUpdated.getTime()) ? 'Unknown' : getRelativeTime(lastUpdated);
            const displayTime = isManual ? `${timeAgo} (local)` : ((isCached || isStale) ? `${timeAgo} (cached)` : timeAgo);

            const cardHTML = `
                <div class="balance-card glass">
                    <div style="width: 100%; display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 1rem;">
                        <div class="meter-title-group">
                            <p class="card-label">Meter ${data.meterNumber}</p>
                            <button type="button" class="copy-meter-btn" data-meter="${data.meterNumber}" title="Copy meter number">Copy</button>
                        </div>
                        <div class="status-badge ${statusClass}">
                            <span class="pulse"></span>
                            <span>${statusText}</span>
                        </div>
                    </div>
                    <div class="balance-amount">
                        <span class="currency">৳</span>
                        <span id="balance-value">${formatCurrency(data.balanceRemaining)}</span>
                    </div>

                    <div class="card-details">
                        <div class="detail-item">
                            <span class="detail-label">Account ID</span>
                            <span class="detail-value">${data.accountId}</span>
                        </div>
                        <div class="detail-item">
                            <span class="detail-label">Updated</span>
                            <span class="detail-value">${displayTime}</span>
                        </div>
                    </div>
                </div>
            `;
            metersContainer.innerHTML += cardHTML;
        });

        metersContainer.querySelectorAll('.copy-meter-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const meter = btn.dataset.meter;
                try {
                    await navigator.clipboard.writeText(meter);
                    btn.textContent = 'Copied!';
                    btn.classList.add('copied');
                    setTimeout(() => {
                        btn.textContent = 'Copy';
                        btn.classList.remove('copied');
                    }, 1500);
                } catch (_) {}
            });
        });

        updateOnlineStatus();
    }

    function formatCurrency(num) {
        return num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    refreshBtn.addEventListener('click', fetchBalance);

    function fetchLocation() {
        const locAddress = document.getElementById('location-address');
        const locCoords = document.getElementById('location-coords');
        const locBadge = document.getElementById('loc-status-badge');
        const locStatusText = document.getElementById('loc-status-text');

        // Try cached location first
        const cachedLoc = getCachedData('dpdc_location_cache');
        if (cachedLoc) {
            locAddress.textContent = cachedLoc.data.address;
            locCoords.textContent = cachedLoc.data.coords;
            locBadge.className = 'status-badge offline';
            locStatusText.textContent = 'Cached';
        }

        if (!navigator.geolocation) {
            if (!cachedLoc) {
                locAddress.textContent = "Dhaka (Default — GPS unavailable)";
                locCoords.textContent = "23.81030, 90.41250";
                locBadge.className = 'status-badge warning';
                locStatusText.textContent = 'Default';
                fetchWeather(23.8103, 90.4125);
                fetchPrayers(23.8103, 90.4125);
            }
            return;
        }

        if (!isOnline()) {
            if (!cachedLoc) {
                locBadge.className = 'status-badge offline';
                locStatusText.textContent = 'Offline';
            }
            return;
        }

        locAddress.textContent = cachedLoc ? cachedLoc.data.address : "Locating...";
        locBadge.className = 'status-badge active';
        locStatusText.textContent = 'Locating';

        navigator.geolocation.getCurrentPosition(async (position) => {
            const lat = position.coords.latitude;
            const lon = position.coords.longitude;

            const coordsStr = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
            locCoords.textContent = coordsStr;

            // Cache coordinates regardless of reverse geocode
            cacheData('dpdc_location_cache', {
                address: locAddress.textContent,
                coords: coordsStr
            });

            try {
                const LOCATION_IQ_KEY = "pk.b7ea6d09c816f9a9a1f46b5c11c9c93d";
                const response = await fetch(`https://us1.locationiq.com/v1/reverse?key=${LOCATION_IQ_KEY}&lat=${lat}&lon=${lon}&format=json`);

                if (!response.ok) {
                    throw new Error("API Limit Reached or Invalid Key");
                }

                const data = await response.json();

                let address = data.display_name;
                const parts = address.split(', ');
                if (parts.length > 4) {
                    address = parts.slice(0, 4).join(', ');
                }

                locAddress.textContent = address;
                locBadge.className = 'status-badge active';
                locStatusText.textContent = 'Active';

                cacheData('dpdc_location_cache', {
                    address: address,
                    coords: coordsStr
                });

            } catch (error) {
                console.error("Error fetching address:", error);
                if (!cachedLoc) {
                    locAddress.textContent = "Location found (Address lookup failed)";
                }
                locBadge.className = 'status-badge offline';
                locStatusText.textContent = 'Offline';
            }

            fetchWeather(lat, lon);
            fetchPrayers(lat, lon);

        }, (error) => {
            console.error("Geolocation error:", error);
            if (!cachedLoc) {
                locBadge.className = 'status-badge warning';
                locStatusText.textContent = 'Default';
                locAddress.textContent = "Dhaka (Default)";
                locCoords.textContent = "23.81030, 90.41250";
                fetchWeather(23.8103, 90.4125);
                fetchPrayers(23.8103, 90.4125);
            }
        });
    }

    async function fetchWeather(lat, lon) {
        // Show cached weather if offline
        const cachedWeather = getCachedData('dpdc_weather_cache');
        if (cachedWeather && !isOnline()) {
            document.getElementById('weather-temp').textContent = cachedWeather.data.temp;
            document.getElementById('weather-icon').textContent = cachedWeather.data.icon;
            document.getElementById('weather-desc').textContent = cachedWeather.data.desc + ' (cached)';
            return;
        }

        try {
            const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current_weather=true`);
            const data = await res.json();
            const temp = data.current_weather.temperature;
            const code = data.current_weather.weathercode;

            let icon = "⛅";
            let desc = "Partly Cloudy";
            if (code === 0) { icon = "☀️"; desc = "Clear Sky"; }
            else if (code <= 3) { icon = "⛅"; desc = "Cloudy"; }
            else if (code <= 48) { icon = "🌫️"; desc = "Foggy"; }
            else if (code <= 67) { icon = "🌧️"; desc = "Rain"; }
            else if (code <= 77) { icon = "❄️"; desc = "Snow"; }
            else if (code >= 80) { icon = "⛈️"; desc = "Thunderstorm"; }

            document.getElementById('weather-temp').textContent = `${temp}°C`;
            document.getElementById('weather-icon').textContent = icon;
            document.getElementById('weather-desc').textContent = desc;

            cacheData('dpdc_weather_cache', { temp: `${temp}°C`, icon, desc });
        } catch (e) {
            console.error("Weather error:", e);
            const cached = getCachedData('dpdc_weather_cache');
            if (cached) {
                document.getElementById('weather-temp').textContent = cached.data.temp;
                document.getElementById('weather-icon').textContent = cached.data.icon;
                document.getElementById('weather-desc').textContent = cached.data.desc + ' (cached)';
            } else {
                document.getElementById('weather-desc').textContent = "Failed to load";
            }
        }
    }

    async function fetchPrayers(lat, lon) {
        // Show cached prayers if offline
        const cachedPrayers = getCachedData('dpdc_prayers_cache');
        if (cachedPrayers && !isOnline()) {
            const t = cachedPrayers.data;
            document.getElementById('pt-fajr').textContent = t.Fajr;
            document.getElementById('pt-dhuhr').textContent = t.Dhuhr;
            document.getElementById('pt-asr').textContent = t.Asr;
            document.getElementById('pt-maghrib').textContent = t.Maghrib;
            document.getElementById('pt-isha').textContent = t.Isha;
            document.getElementById('hijri-date').textContent = t.hijri + ' (cached)';
            return;
        }

        try {
            const dateStr = new Date().getDate() + '-' + (new Date().getMonth() + 1) + '-' + new Date().getFullYear();
            const res = await fetch(`https://api.aladhan.com/v1/timings/${dateStr}?latitude=${lat}&longitude=${lon}&method=1`);
            const data = await res.json();

            const timings = data.data.timings;
            document.getElementById('pt-fajr').textContent = timings.Fajr;
            document.getElementById('pt-dhuhr').textContent = timings.Dhuhr;
            document.getElementById('pt-asr').textContent = timings.Asr;
            document.getElementById('pt-maghrib').textContent = timings.Maghrib;
            document.getElementById('pt-isha').textContent = timings.Isha;

            const hijri = data.data.date.hijri.date;
            document.getElementById('hijri-date').textContent = hijri;

            cacheData('dpdc_prayers_cache', {
                Fajr: timings.Fajr,
                Dhuhr: timings.Dhuhr,
                Asr: timings.Asr,
                Maghrib: timings.Maghrib,
                Isha: timings.Isha,
                hijri: hijri
            });
        } catch (e) {
            console.error("Prayer time error:", e);
            const cached = getCachedData('dpdc_prayers_cache');
            if (cached) {
                const t = cached.data;
                document.getElementById('pt-fajr').textContent = t.Fajr;
                document.getElementById('pt-dhuhr').textContent = t.Dhuhr;
                document.getElementById('pt-asr').textContent = t.Asr;
                document.getElementById('pt-maghrib').textContent = t.Maghrib;
                document.getElementById('pt-isha').textContent = t.Isha;
                document.getElementById('hijri-date').textContent = t.hijri + ' (cached)';
            }
        }
    }

    let historyChartInstance = null;
    async function fetchHistory() {
        const cachedHistory = getCachedData('dpdc_history_cache');
        if (cachedHistory) {
            latestHistory = cachedHistory.data;
            renderChart(mergeHistoryWithManual(cachedHistory.data));
        }

        try {
            const res = await fetch('api/history.json?t=' + new Date().getTime());
            if (!res.ok) throw new Error('History fetch failed');
            const data = await res.json();

            latestHistory = data;
            cacheData('dpdc_history_cache', data);
            renderChart(mergeHistoryWithManual(data));
        } catch (e) {
            console.error("History chart error:", e);
            const cached = getCachedData('dpdc_history_cache');
            if (cached && !cachedHistory) {
                latestHistory = cached.data;
                renderChart(mergeHistoryWithManual(cached.data));
            }
        }
    }

    function renderChart(data) {
        const meters = Object.keys(data);
        if (meters.length === 0) return;

        const datasets = [];
        const colors = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444'];

        let labels = [];
        let maxLen = 0;
        let longestMeter = "";

        meters.forEach(meter => {
            if (data[meter].length > maxLen) {
                maxLen = data[meter].length;
                longestMeter = meter;
            }
        });

        if (longestMeter) {
            labels = data[longestMeter].map(item => item.time.split(',')[1].trim());
        }

        meters.forEach((meter, index) => {
            datasets.push({
                label: `Meter ${meter}`,
                data: data[meter].map(item => item.balance),
                borderColor: colors[index % colors.length],
                tension: 0.4,
                pointRadius: 3,
                borderWidth: 2,
                fill: false
            });
        });

        const ctx = document.getElementById('historyChart').getContext('2d');

        if (historyChartInstance) {
            historyChartInstance.destroy();
        }

        Chart.defaults.color = '#94a3b8';
        Chart.defaults.font.family = 'Inter';

        historyChartInstance = new Chart(ctx, {
            type: 'line',
            data: {
                labels: labels,
                datasets: datasets
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: {
                    mode: 'index',
                    intersect: false,
                },
                plugins: {
                    legend: {
                        labels: {
                            color: '#e2e8f0',
                            usePointStyle: true,
                            boxWidth: 6
                        }
                    },
                    tooltip: {
                        backgroundColor: 'rgba(15, 23, 42, 0.9)',
                        titleColor: '#fff',
                        bodyColor: '#cbd5e1',
                        borderColor: 'rgba(255,255,255,0.1)',
                        borderWidth: 1
                    }
                },
                scales: {
                    y: {
                        grid: {
                            color: 'rgba(255, 255, 255, 0.05)',
                            drawBorder: false,
                        },
                        ticks: {
                            callback: function(value) {
                                return '৳' + value;
                            }
                        }
                    },
                    x: {
                        grid: {
                            display: false
                        }
                    }
                }
            }
        });
    }

    function showCachedWeatherAndPrayers() {
        const cachedWeather = getCachedData('dpdc_weather_cache');
        if (cachedWeather) {
            document.getElementById('weather-temp').textContent = cachedWeather.data.temp;
            document.getElementById('weather-icon').textContent = cachedWeather.data.icon;
            document.getElementById('weather-desc').textContent = cachedWeather.data.desc + ' (cached)';
        }

        const cachedPrayers = getCachedData('dpdc_prayers_cache');
        if (cachedPrayers) {
            const t = cachedPrayers.data;
            document.getElementById('pt-fajr').textContent = t.Fajr;
            document.getElementById('pt-dhuhr').textContent = t.Dhuhr;
            document.getElementById('pt-asr').textContent = t.Asr;
            document.getElementById('pt-maghrib').textContent = t.Maghrib;
            document.getElementById('pt-isha').textContent = t.Isha;
            document.getElementById('hijri-date').textContent = t.hijri + ' (cached)';
        }
    }

    // Manual balance modal & desktop GitHub-sync wiring
    const manualModal = document.getElementById('manual-modal');
    const manualOpenBtn = document.getElementById('manual-update-btn');
    const manualCloseBtn = document.getElementById('manual-modal-close');
    const manualForm = document.getElementById('manual-balance-form');
    const manualResetBtn = document.getElementById('manual-reset-btn');
    const manualDesc = document.getElementById('manual-modal-desc');
    const manualSaveBtn = document.getElementById('manual-save-btn');
    const inputM1 = document.getElementById('input-meter-30063197');
    const inputM2 = document.getElementById('input-meter-32405143');
    let desktopSyncEnabled = false;

    async function checkDesktopSync() {
        const host = window.location.hostname;
        if (host !== '127.0.0.1' && host !== 'localhost') return;
        try {
            const res = await fetch('api/desktop-status');
            if (res.ok) {
                const info = await res.json();
                if (info && info.desktopSync) {
                    desktopSyncEnabled = true;
                    if (manualDesc) {
                        manualDesc.textContent = 'Check live on DPDC Quick Pay, then save here to update your Desktop & sync directly to your Phone via GitHub.';
                    }
                    if (manualSaveBtn) {
                        manualSaveBtn.textContent = 'Save & Sync to Phone';
                    }
                }
            }
        } catch (_) {}
    }

    function openManualModal() {
        const findVal = (m) => {
            const item = latestBalances.find(x => String(x.meterNumber) === m);
            return item && item.balanceRemaining != null ? item.balanceRemaining : '';
        };
        if (inputM1) inputM1.value = findVal('30063197');
        if (inputM2) inputM2.value = findVal('32405143');
        manualModal?.classList.remove('hidden');
    }

    function closeManualModal() {
        manualModal?.classList.add('hidden');
    }

    manualOpenBtn?.addEventListener('click', openManualModal);
    manualCloseBtn?.addEventListener('click', closeManualModal);
    manualModal?.addEventListener('click', (e) => {
        if (e.target === manualModal) closeManualModal();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && manualModal && !manualModal.classList.contains('hidden')) {
            closeManualModal();
        }
    });

    manualForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const v1 = parseFloat((inputM1?.value || '').replace(/,/g, '').trim());
        const v2 = parseFloat((inputM2?.value || '').replace(/,/g, '').trim());
        if (Number.isNaN(v1) || v1 < 0 || Number.isNaN(v2) || v2 < 0) return;

        if (desktopSyncEnabled) {
            const prevText = manualSaveBtn ? manualSaveBtn.textContent : 'Save & Sync to Phone';
            if (manualSaveBtn) {
                manualSaveBtn.disabled = true;
                manualSaveBtn.textContent = 'Syncing to GitHub...';
            }
            try {
                const res = await fetch('api/update-balance', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ '30063197': v1, '32405143': v2 })
                });
                const result = await res.json();
                if (!res.ok || !result.ok) throw new Error(result.message || 'Sync failed');

                localStorage.removeItem('dpdc_manual_override');
                localStorage.removeItem('dpdc_manual_history');
                latestServerBalances = result.balances || latestServerBalances;
                latestHistory = result.history || latestHistory;
                cacheData('dpdc_balance_cache', latestServerBalances);
                cacheData('dpdc_history_cache', latestHistory);
                updateUI(latestServerBalances, false);
                renderChart(latestHistory);
                closeManualModal();
                return;
            } catch (err) {
                console.error('Desktop sync error:', err);
            } finally {
                if (manualSaveBtn) {
                    manualSaveBtn.disabled = false;
                    manualSaveBtn.textContent = prevText;
                }
            }
        }

        cacheData('dpdc_manual_override', { '30063197': v1, '32405143': v2 });

        const now = new Date();
        const timeLabel = now.toLocaleDateString('en-US', { month: 'short', day: '2-digit' }) + ', ' +
            now.toTimeString().slice(0, 5);
        const existingHist = getCachedData('dpdc_manual_history')?.data || { '30063197': [], '32405143': [] };
        existingHist['30063197'] = [...(existingHist['30063197'] || []), { time: timeLabel, balance: v1 }].slice(-20);
        existingHist['32405143'] = [...(existingHist['32405143'] || []), { time: timeLabel, balance: v2 }].slice(-20);
        cacheData('dpdc_manual_history', existingHist);

        const base = latestServerBalances.length ? latestServerBalances : (getCachedData('dpdc_balance_cache')?.data || []);
        updateUI(mergeBalancesWithManual(base), false);
        renderChart(mergeHistoryWithManual(latestHistory));
        closeManualModal();
    });

    manualResetBtn?.addEventListener('click', () => {
        localStorage.removeItem('dpdc_manual_override');
        localStorage.removeItem('dpdc_manual_history');
        closeManualModal();
        fetchBalance(false);
    });

    showCachedWeatherAndPrayers();
    checkDesktopSync();

    // Initial fetch
    fetchBalance();

    // Register Service Worker
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('sw.js')
                .then(registration => {
                    console.log('SW registered: ', registration);
                })
                .catch(registrationError => {
                    console.log('SW registration failed: ', registrationError);
                });
        });
    }
});
