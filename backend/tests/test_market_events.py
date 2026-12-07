import unittest

from backend.market_events import purchases


class Form4Tests(unittest.TestCase):
    def test_purchase_uses_reporting_owner_roles_and_ignores_transaction_grants(self):
        filing = b'''<ownershipDocument>
          <issuer><issuerName>Example Corp</issuerName><issuerTradingSymbol>EXMP</issuerTradingSymbol></issuer>
          <reportingOwner><reportingOwnerId><rptOwnerName>Example Buyer</rptOwnerName></reportingOwnerId>
          <reportingOwnerRelationship><isOfficer>true</isOfficer><officerTitle>Chief Executive Officer</officerTitle>
          <isDirector>1</isDirector></reportingOwnerRelationship></reportingOwner>
          <nonDerivativeTable><nonDerivativeTransaction>
          <securityTitle><value>Common Stock</value></securityTitle>
          <transactionDate><value>2026-01-03</value></transactionDate>
          <transactionCoding><transactionCode>P</transactionCode></transactionCoding>
          <transactionAmounts><transactionShares><value>10</value></transactionShares>
          <transactionPricePerShare><value>30</value><footnoteId id="F1"/></transactionPricePerShare>
          <transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode></transactionAmounts>
          </nonDerivativeTransaction><nonDerivativeTransaction>
          <transactionCoding><transactionCode>A</transactionCode></transactionCoding>
          </nonDerivativeTransaction></nonDerivativeTable>
          <footnotes><footnote id="F1">Reported weighted-average price.</footnote></footnotes>
        </ownershipDocument>'''
        rows = purchases(filing, '20260105', 'edgar/data/123/test.txt', 'test', {'EXMP'})
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['amount'], 300)
        self.assertEqual(rows[0]['owners'], [{'name': 'Example Buyer', 'role': 'Chief Executive Officer, Director'}])
        self.assertEqual(rows[0]['notes'], ['Reported weighted-average price.'])
        self.assertEqual(purchases(filing, '20260105', 'test', 'test', set()), [])

    def test_fda_return_uses_first_market_close_on_or_after_approval(self):
        from backend.analytics import approval_returns

        sessions = ['2026-01-02', '2026-01-05', '2026-01-06']
        approvals = [{'id': 'a', 'ticker': 'MATCH, OTHER', 'date': '2026-01-03'},
                     {'id': 'b', 'ticker': 'MATCH', 'date': '2026-01-06'}]
        prices = {'MATCH': {'2026-01-05': (8, 10), '2026-01-06': (11, 12)}}
        self.assertEqual(approval_returns(approvals, prices, sessions), {
            'a': [{'ticker': 'MATCH', 'value': 20, 'start': '2026-01-05', 'end': '2026-01-06'}]
        })

    def test_ownership_estimate_uses_period_known_by_form4_filing(self):
        from backend.form4_ownership import ownership

        transaction = {'date': '2026-04-03', 'filed': '2026-04-06', 'following': 2000, 'shares': 400}
        facts = [{'shares': 10000, 'asof': '2026-03-31', 'filed': '2026-04-02', 'cover': True, 'accession': 'a'},
                 {'shares': 20000, 'asof': '2026-04-01', 'filed': '2026-04-07', 'cover': True, 'accession': 'b'}]
        result = ownership(transaction, facts)
        self.assertEqual((result['before'], result['after'], result['change']), (16, 20, 4))
        self.assertIsNone(ownership({**transaction, 'following': None}, facts))
        self.assertIsNone(ownership({**transaction, 'title': 'Preferred Stock'}, facts))
