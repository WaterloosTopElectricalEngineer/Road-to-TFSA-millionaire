import json
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from backend.analytics import days, inside, member_stats, metrics
from backend.providers import csv_prices, parse_house
from backend.update import alert, normalize, update, write

NOW = '2026-01-18T15:00:00+00:00'
FILING = {'DocID': '1234567', 'FilingDate': '1/16/2026', 'First': 'Jordan',
          'Last': 'Example', 'StateDst': 'CA01'}
EXAMPLE = '''Status:               Member
           SP          Example Corporation P                    1/14/2026 1/14/2026      $15,001 -
                       Common Stock (EX) [ST]                                             $50,000
                       F      S      : New

           JT          Example Corporation (EX) [ST]  S (partial) 1/15/2026 1/15/2026     $1,001 - $15,000
                       F      S      : New
'''
URL = 'https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/1234567.pdf'


def rows(text=EXAMPLE):
    return parse_house(text, FILING, URL, NOW, ([], []))


class DisclosureTests(unittest.TestCase):
    def test_parse_and_classify(self):
        buy, sell = rows()
        self.assertEqual((buy['ticker'], buy['asset'], buy['owner'], buy['high']), ('EX', 'ST', 'Spouse', 50000))
        self.assertEqual((sell['action'], sell['owner']), ('Partial sale', 'Joint'))
        self.assertEqual(days(buy['trade'], buy['filed']), 2)
        self.assertIsNone(buy['publication'])
        self.assertNotEqual(buy['filed'], buy['discovered'][:10])

    def test_execution_window_includes_day_zero_through_29(self):
        self.assertTrue(inside('2026-01-03', '2026-02-01', 30))
        self.assertFalse(inside('2026-01-02', '2026-02-01', 30))
        self.assertFalse(inside('2026-02-02', '2026-02-01', 30))
        base = {**rows()[0], 'trade': '2025-12-01', 'filed': '2026-01-16', 'delay': 46, 'horizons': {}}
        results = member_stats([base], '2026-02-01', '2025-12-01')
        self.assertEqual(results['recent'], 0)
        self.assertAlmostEqual(results['monthly'], 30.4375 / 63)
        self.assertEqual(results['sample'], 0)
        self.assertIsNone(results['win'])

    def test_normalization_keeps_legitimate_repeated_occurrences(self):
        buy, _ = rows()
        other = {**buy, 'id': 'different', 'filingId': 'second'}
        self.assertEqual(len(normalize({'first': [buy, buy], 'second': [other]}, {})), 2)

    def test_amendment_review_and_replacement(self):
        buy, sell = rows(EXAMPLE.replace(': New', ': Amended', 1))
        self.assertEqual(buy['amendment'], 'review')
        self.assertEqual(normalize({'first': [buy, sell]}, {}), [sell])
        fixed = {**buy, 'amendment': 'new', 'filingId': 'second', 'low': 16001}
        self.assertEqual(normalize({'first': [buy, sell], 'second': [fixed]}, {'first': 'second'}), [fixed])


class PriceTests(unittest.TestCase):
    def setUp(self):
        # Jan 17–18 weekend and Jan 19 market holiday.
        self.sessions = ['2026-01-14', '2026-01-15', '2026-01-16', '2026-01-20', '2026-01-21', '2026-01-22']
        self.prices = {'EX': dict(zip(self.sessions, [(48,50),(50,51),(51,52),(52,54),(54,57.2),(57.2,60)])),
                       'SPY': dict(zip(self.sessions, [(98,100),(100,101),(101,102),(104,105),(105,106.08),(106,108)]))}
        self.buy = rows()[0]

    def test_holiday_next_open_and_aligned_excess(self):
        result = metrics(self.buy,self.prices,self.sessions,'observed')
        self.assertEqual(result['entry'], '2026-01-20')
        self.assertAlmostEqual(result['executionReturn'], 20)
        self.assertAlmostEqual(result['executionExcess'], 12)
        self.assertAlmostEqual(result['horizons']['1']['value'], 10)
        self.assertAlmostEqual(result['horizons']['1']['excess'], 8)
        self.assertNotIn('5', result['horizons'])

    def test_missing_exact_endpoint_is_unavailable(self):
        self.prices['EX'].pop('2026-01-20')
        result = metrics(self.buy,self.prices,self.sessions,'observed')
        self.assertIsNone(result['entryPrice'])
        self.assertIsNone(result['post'])
        self.assertEqual(result['horizons'], {})

    def test_unpublished_legacy_trades_are_not_observable_early(self):
        buy = {**self.buy,'discovered':'2026-01-23T03:45:00+00:00'}
        result = metrics(buy,self.prices,self.sessions,'observed')
        self.assertEqual(result['available'], '2026-01-22')
        self.assertIsNone(result['entry'])

    def test_adjusted_split_is_economic_return_continuity(self):
        # Raw prices 100 before a 2:1 split and 52 afterwards. Input is normalized to 50 and 52.
        self.prices['EX'] = {'2026-01-14':(49,50),'2026-01-22':(51,52)}
        self.assertEqual(metrics(self.buy,self.prices,self.sessions,'observed')['executionReturn'],4)

    def test_csv_validation(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'bars.csv'
            path.write_text('ticker,date,open,close\nSPY,2026-01-20,104,105\n')
            self.assertEqual(csv_prices(path)['SPY']['2026-01-20'],(104,105))
            path.write_text('ticker,date,open,close\nSPY,2026-01-20,104,nan\n')
            with self.assertRaises(ValueError):
                csv_prices(path)


class StateTests(unittest.TestCase):
    def test_provider_failure_keeps_previous_dataset(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            output = folder / 'snapshot.json'
            prior = {'updated': NOW, 'trades': [{'id':'previous'}], 'prices': {}}
            write(output, prior)
            args = SimpleNamespace(output=output,state=folder/'cache',amendments=folder/'none.json',source='public',years=[2026])
            with patch('backend.update.roster', return_value=([], [])), patch('backend.update.public_rows', side_effect=OSError):
                self.assertFalse(update(args))
            result = json.loads(output.read_text())
            self.assertEqual(result['trades'], prior['trades'])
            self.assertEqual(result['updated'], NOW)
            self.assertEqual(result['status'], 'failed')
            self.assertIn('attempted', result)

    @patch('backend.update.urllib.request.urlopen')
    def test_alert_baseline_and_deduplication(self, send):
        response = Mock(status=204)
        send.return_value.__enter__.return_value = response
        with tempfile.TemporaryDirectory() as temp:
            file = Path(temp)/'alerts.json'
            buy = {**rows()[0],'delay':2}
            webhook = 'https://discord.com/api/webhooks/123/example'
            settings = (webhook, 7, 1000, {'EX'}, set(), {'purchase'})
            self.assertTrue(alert({'trades':[buy],'attempted':NOW},file,*settings))
            self.assertEqual(send.call_count,0)
            new = {**buy,'id':'new'}
            self.assertTrue(alert({'trades':[new,buy],'attempted':NOW},file,*settings))
            self.assertTrue(alert({'trades':[new,buy],'attempted':NOW},file,*settings))
            self.assertEqual(send.call_count,1)


if __name__ == '__main__':
    unittest.main()
