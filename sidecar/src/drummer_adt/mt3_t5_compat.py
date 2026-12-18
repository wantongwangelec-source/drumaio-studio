"""transformers >= 4.57 T5 attention compatibility shim for YourMT3.

YourMT3's bundled multi-T5 decoder calls `T5Attention.forward` for its
full-sequence (non-generation) self-attention without supplying
`cache_position`. transformers 4.57 made that argument load-bearing:

    real_seq_length = query_length if query_length is not None \
        else cache_position[-1] + 1          # modeling_t5.py:534

so with both `query_length` and `cache_position` None it raises
``TypeError: 'NoneType' object is not subscriptable``.

The sidecar pins ``transformers>=4.57`` because the *mr_mt3* backend needs
it, so we can't simply downgrade. This shim wraps ``T5Attention.forward``
and, only when it sees a no-cache full-sequence self-attention call
(`cache_position`, `query_length`, `key_value_states`, `past_key_values`
all None), synthesizes ``cache_position = arange(seq_length)`` — exactly
what ``T5Stack.forward`` would have passed. Every other call path
(generation, cross-attention, cached decode — i.e. the mr_mt3 path that
already works) is left untouched, so the patch is a safe no-op there.

`apply()` is idempotent.
"""

from __future__ import annotations

_PATCHED = False


def apply() -> None:
    global _PATCHED
    if _PATCHED:
        return
    import torch
    import transformers
    from transformers.models.t5 import modeling_t5

    # The missing-cache_position contract only exists on transformers
    # >= 4.57. On the older releases YourMT3 was written against (<= 4.45)
    # `T5Attention.forward` has no `cache_position` parameter at all, so
    # injecting it would raise — make the shim a no-op there.
    ver = tuple(int(x) for x in transformers.__version__.split(".")[:2])
    if ver < (4, 57):
        _PATCHED = True
        return

    orig_forward = modeling_t5.T5Attention.forward

    def forward(self, hidden_states, *args, **kwargs):  # noqa: ANN001
        # The internal callers (T5LayerSelfAttention / T5LayerCrossAttention)
        # always invoke this with keyword arguments, so positional `args`
        # is empty in practice — but bail out of the fix-up if anything is
        # passed positionally to avoid mis-binding.
        if (
            not args
            and kwargs.get("cache_position") is None
            and kwargs.get("query_length") is None
            and kwargs.get("key_value_states") is None
            and kwargs.get("past_key_values") is None
        ):
            seq_length = hidden_states.shape[1]
            kwargs["cache_position"] = torch.arange(
                seq_length, device=hidden_states.device
            )
        return orig_forward(self, hidden_states, *args, **kwargs)

    modeling_t5.T5Attention.forward = forward
    _PATCHED = True
