from datetime import date, timedelta
import unittest

from backend.analytics import dashboard_gains


class DashboardGainsTests(unittest.TestCase):
    def test_filing_proxy_uses_next_session_and_excludes_immature_horizons(self):
        sessions = [(date(2025, 1, 1) + timedelta(days=i)).isoformat() for i in range(45)]
        ticker = {session: (100, 100) for session in sessions}
        ticker[sessions[43]] = (110, 120)
        trade = {'ticker': 'ABC', 'asset': 'ST', 'action': 'Purchase', 'filed': sessions[0], 'publication': None}
        self.assertEqual(dashboard_gains(trade, {'ABC': ticker}, sessions)[0], {'21': 0, '42': 20})
        self.assertEqual(dashboard_gains({**trade, 'filed': '2024-12-30'}, {'ABC': ticker}, sessions)[0], {})
        self.assertEqual(dashboard_gains({**trade, 'publication': sessions[2]}, {'ABC': ticker}, sessions)[0], {'21': 0})

    def test_extends_retained_gain_after_entry_leaves_rolling_window(self):
        sessions = [(date(2025, 1, 1) + timedelta(days=i)).isoformat() for i in range(275)]
        trade = {'ticker': 'ABC', 'asset': 'ST', 'action': 'Purchase', 'filed': sessions[0], 'publication': None}
        initial = {session: (100, 110) for session in sessions[:240]}
        gains, checkpoint, dates = dashboard_gains(trade, {'ABC': initial}, sessions[:240])
        self.assertEqual(checkpoint['sessions'], 231)
        self.assertNotIn('252', gains)
        # Prices are rescaled after a split. Only the ratio in the new window is used.
        rolling = {session: (55, 55) for session in sessions[15:]}
        rolling[sessions[253]] = (60, 66)
        old = {'dashboardGains': gains, 'dashboardGainCheckpoint': checkpoint, 'dashboardGainDates': dates}
        extended, _, extended_dates = dashboard_gains(trade, {'ABC': rolling}, sessions[15:], old)
        self.assertEqual(extended['252'], 32)
        self.assertEqual(extended_dates['252'], sessions[253])
        self.assertEqual(extended['42'], gains['42'])

    def test_marketparquet_sample_and_authenticated_day_columns(self):
        import io
        from datetime import datetime
        import pyarrow as pa
        import pyarrow.parquet as parquet
        from backend.marketparquet import daily_rows

        for column, stamp in [('date', date(2025, 1, 2)), ('timestamp', datetime(2025, 1, 2))]:
            with self.subTest(column=column):
                payload = io.BytesIO()
                parquet.write_table(pa.table({column: [stamp], 'symbol': ['SPY'], 'open': [100.0], 'close': [101.0]}), payload)
                self.assertEqual(daily_rows(payload.getvalue(), '2025-01-02', {'SPY'}), {'SPY': (100.0, 101.0)})
