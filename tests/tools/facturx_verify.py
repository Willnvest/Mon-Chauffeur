# Relecture indépendante (lxml, pypdf) des factures électroniques Factur-X générées par l'application
import subprocess, sys
from decimal import Decimal
from lxml import etree
import pypdf
subprocess.run(['node', 'tests/tools/facturx_check.mjs'], check=True, stdout=subprocess.DEVNULL)
NS = {'rsm': 'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100', 'ram': 'urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100', 'udt': 'urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100'}
ok = fail = 0
def check(name, cond):
    global ok, fail
    print(('OK    ' if cond else 'ÉCHEC ') + name); ok += bool(cond); fail += (not cond)
D = lambda t, p: Decimal(t.xpath(p, namespaces=NS)[0].text)
S = lambda t, p: (t.xpath(p, namespaces=NS) or [None])[0]
SUM = '//ram:SpecifiedTradeSettlementHeaderMonetarySummation/'
for k in ['tva', 'franchise', 'avoir']:
    raw = open(f'/tmp/fx-{k}.xml', 'rb').read()
    t = etree.fromstring(raw)
    lines = sum(Decimal(e.text) for e in t.xpath('//ram:SpecifiedTradeSettlementLineMonetarySummation/ram:LineTotalAmount', namespaces=NS))
    tax = sum(Decimal(e.text) for e in t.xpath('//ram:ApplicableHeaderTradeSettlement/ram:ApplicableTradeTax/ram:CalculatedAmount', namespaces=NS))
    basis = sum(Decimal(e.text) for e in t.xpath('//ram:ApplicableHeaderTradeSettlement/ram:ApplicableTradeTax/ram:BasisAmount', namespaces=NS))
    check(f'{k} : profil Factur-X BASIC (EN 16931)', S(t, '//ram:GuidelineSpecifiedDocumentContextParameter/ram:ID').text.endswith('factur-x.eu:1p0:basic'))
    check(f'{k} : somme des lignes = total HT = base de TVA', lines == D(t, SUM + 'ram:LineTotalAmount') == D(t, SUM + 'ram:TaxBasisTotalAmount') == basis)
    check(f'{k} : TVA ventilée = TVA totale ; HT + TVA = TTC', tax == D(t, SUM + 'ram:TaxTotalAmount') and D(t, SUM + 'ram:LineTotalAmount') + tax == D(t, SUM + 'ram:GrandTotalAmount'))
    check(f'{k} : vendeur identifié (SIREN, schéma 0002) et pays FR', S(t, '//ram:SellerTradeParty/ram:SpecifiedLegalOrganization/ram:ID[@schemeID="0002"]') is not None and S(t, '//ram:SellerTradeParty//ram:CountryID').text == 'FR')
    check(f'{k} : date au format 102 (AAAAMMJJ)', S(t, '//rsm:ExchangedDocument/ram:IssueDateTime/udt:DateTimeString[@format="102"]').text == '20261202')
    pdf = pypdf.PdfReader(f'/tmp/fx-{k}.pdf')
    att = pdf.attachments.get('factur-x.xml')
    check(f'{k} : PDF lisible avec le XML intégré à l\'identique', att is not None and att[0] == raw and len(pdf.pages) >= 1)
tva = etree.parse('/tmp/fx-tva.xml')
check('TVA 10 % : catégorie S, TVA calculée 9,27 € sur 92,73 € HT', S(tva, '//ram:ApplicableHeaderTradeSettlement/ram:ApplicableTradeTax/ram:CategoryCode').text == 'S' and D(tva, SUM + 'ram:TaxTotalAmount') == Decimal('9.27'))
check('B2B : acheteur identifié par son SIREN, numéro de TVA vendeur', S(tva, '//ram:BuyerTradeParty/ram:SpecifiedLegalOrganization/ram:ID').text == '987654321' and S(tva, '//ram:SellerTradeParty/ram:SpecifiedTaxRegistration/ram:ID[@schemeID="VA"]').text == 'FR32123456789')
check('caractères spéciaux échappés (<VIP>, &)', 'Transfert gare → aéroport <VIP>' in [e.text for e in tva.xpath('//ram:SpecifiedTradeProduct/ram:Name', namespaces=NS)])
fr = etree.parse('/tmp/fx-franchise.xml')
check('franchise : catégorie E, motif art. 293 B, TVA 0', S(fr, '//ram:ApplicableHeaderTradeSettlement/ram:ApplicableTradeTax/ram:CategoryCode').text == 'E' and '293 B' in S(fr, '//ram:ExemptionReason').text and D(fr, SUM + 'ram:TaxTotalAmount') == 0)
av = etree.parse('/tmp/fx-avoir.xml')
check('avoir : type 381, montants positifs, référence à la facture d\'origine', S(av, '//rsm:ExchangedDocument/ram:TypeCode').text == '381' and D(av, SUM + 'ram:GrandTotalAmount') > 0 and S(av, '//ram:InvoiceReferencedDocument/ram:IssuerAssignedID').text == 'F-2026-0007')
print(f'Factur-X : {ok}/{ok + fail} vérifications réussies'); sys.exit(1 if fail else 0)
