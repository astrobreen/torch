import pytest

from app.ingestion.akshare_client import AKShareClient, detect_market


class TestDetectMarket:
    def test_sse_main(self):
        assert detect_market("600519") == "SSE"

    def test_sse_star(self):
        assert detect_market("688981") == "SSE"

    def test_szse_main(self):
        assert detect_market("000858") == "SZSE"

    def test_szse_chinext(self):
        assert detect_market("300750") == "SZSE"

    def test_hkex(self):
        assert detect_market("00700") == "HKEX"

    def test_index(self):
        assert detect_market("000001") == "INDEX"
        assert detect_market("000300") == "INDEX"

    def test_invalid(self):
        with pytest.raises(ValueError):
            detect_market("INVALID")


class TestAKShareClientHelpers:
    def test_is_a_share(self):
        client = AKShareClient()
        assert client._is_a_share("600519")
        assert client._is_a_share("000858")
        assert not client._is_a_share("00700")
        assert not client._is_a_share("abc")

    def test_is_hk(self):
        client = AKShareClient()
        assert client._is_hk("00700")
        assert client._is_hk("09988")
        assert not client._is_hk("600519")

    def test_market_status_keys(self):
        client = AKShareClient()
        status = client.market_status()
        assert "sse" in status
        assert "szse" in status
        assert "hkex" in status
        assert "server_time" in status
