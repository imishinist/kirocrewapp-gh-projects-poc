"""Exercise the installed host verifier when available; never copy its implementation."""
import hashlib
import hmac
import os
import time
import unittest
from unittest.mock import patch
from backend.server import authorized

try:
    from kiro_crew.apps.proxy_auth import verify_proxy_request
except ImportError:
    verify_proxy_request=None


@unittest.skipUnless(verify_proxy_request, 'requires the installed Kiro Crew host SDK')
class HostSignatureTests(unittest.TestCase):
    def test_signed_raw_target_and_body(self):
        target='/api/goals?name=%E6%9B%B4%E6%96%B0'
        body=b'{"amount":3}'
        ts=str(int(time.time()))
        message=f'{ts}:POST:{target}:{hashlib.sha256(body).hexdigest()}'
        header=ts+':'+hmac.new(b'test-key-only',message.encode(),hashlib.sha256).hexdigest()
        with patch.dict(os.environ,{'KIROCREW_PROXY_SECRET':'test-key-only'}):
            self.assertTrue(authorized(header,'POST',target,body))
            self.assertFalse(authorized(header,'GET',target,body))
            self.assertFalse(authorized(header,'POST',target,b'{}'))
            self.assertFalse(authorized(header,'POST','/api/goals',body))
            self.assertFalse(authorized('0:'+header.split(':')[1],'POST',target,body))
        with patch.dict(os.environ,{'KIROCREW_PROXY_SECRET':''}):
            self.assertFalse(authorized(header,'POST',target,body))
