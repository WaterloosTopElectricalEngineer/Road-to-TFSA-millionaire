from datetime import date, timedelta
import unittest

from backend.analytics import dashboard_gains


class DashboardGainsTests(unittest.TestCase):
    def test_filing_proxy_uses_next_session_and_excludes_immature_horizons(self):
        sessions = [(date(2025, 1, 1) + timedelta(days=i)).isoformat() for i in range(45)]
        ticker = {session: (100, 100) for session in sessions}
        ticker[sessions[43]] = (110, 120)
        trade = {'ticker': 'ABC', 'asset': 'ST', 'action': 'Purchase', 'filed': sessions[0], 'publication': None}
        self.assertEqual(dashboard_gains(trade, {'ABC': ticker}, sessions), {'42': 20})
        self.assertEqual(dashboard_gains({**trade, 'filed': '2024-12-30'}, {'ABC': ticker}, sessions), {})
        self.assertEqual(dashboard_gains({**trade, 'publication': sessions[2]}, {'ABC': ticker}, sessions), {})
