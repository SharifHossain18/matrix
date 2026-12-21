import sys
import json
import os
from datetime import datetime, timezone, timedelta
from dpdc import DpdcPrepaid

METER_NUMBERS = ['30063197', '32405143']
BD_TZ = timezone(timedelta(hours=6))


def load_existing_balances(balance_file):
    if not os.path.exists(balance_file):
        return {}
    try:
        with open(balance_file, 'r', encoding='utf-8') as f:
            existing = json.load(f)
        if isinstance(existing, list):
            return {str(item.get('meterNumber')): item for item in existing if item.get('meterNumber')}
    except Exception:
        pass
    return {}


def fetch_balance():
    os.makedirs('api', exist_ok=True)
    balance_file = 'api/balance.json'
    existing_by_meter = load_existing_balances(balance_file)

    all_data = []
    fresh_items = []
    now_bd = datetime.now(BD_TZ)

    for meter in METER_NUMBERS:
        if meter == 'ENTER_SECOND_METER_HERE':
            continue

        try:
            print(f"Fetching balance for meter: {meter}")
            client = DpdcPrepaid(meter)
            result = client.get_balance()
            data = dict(result or {})

            # Support both dpdc>=1.4.0 snake_case and older camelCase keys
            raw_balance = data.get("balance_remaining")
            if raw_balance is None:
                raw_balance = data.get("balanceRemaining")
            if raw_balance is None:
                raise ValueError("Empty balance response from DPDC API")

            output = {
                "meterNumber": meter,
                "accountId": data.get("account_id") or data.get("accountId") or "",
                "accountType": data.get("account_type") or data.get("accountType") or "",
                "balanceRemaining": float(raw_balance),
                "connectionStatus": data.get("connection_status") or data.get("connectionStatus") or "Unknown",
                "lastUpdated": now_bd.isoformat(),
                "stale": False
            }
            all_data.append(output)
            fresh_items.append(output)

        except Exception as e:
            print(f"Error fetching balance for {meter}: {e}")
            # Preserve last known reading instead of wiping balance.json to []
            if meter in existing_by_meter:
                prev = dict(existing_by_meter[meter])
                prev["stale"] = True
                all_data.append(prev)

    if not fresh_items:
        print("Warning: No fresh meter data fetched; preserving existing api/balance.json.")
        if all_data:
            with open(balance_file, 'w', encoding='utf-8') as f:
                json.dump(all_data, f, indent=4)
        return

    with open(balance_file, 'w', encoding='utf-8') as f:
        json.dump(all_data, f, indent=4)

    # Handle history (only append fresh readings)
    history_file = 'api/history.json'
    history_data = {}
    if os.path.exists(history_file):
        try:
            with open(history_file, 'r', encoding='utf-8') as f:
                history_data = json.load(f)
        except Exception:
            history_data = {}

    time_label = now_bd.strftime("%b %d, %H:%M")
    for item in fresh_items:
        meter = item["meterNumber"]
        if meter not in history_data or not isinstance(history_data[meter], list):
            history_data[meter] = []

        history_data[meter].append({
            "time": time_label,
            "balance": item["balanceRemaining"]
        })

        # Keep only the last 48 readings
        if len(history_data[meter]) > 48:
            history_data[meter] = history_data[meter][-48:]

    with open(history_file, 'w', encoding='utf-8') as f:
        json.dump(history_data, f, indent=4)

    print("Successfully updated api/balance.json and api/history.json")
    print(json.dumps(all_data, indent=2))


if __name__ == "__main__":
    fetch_balance()
