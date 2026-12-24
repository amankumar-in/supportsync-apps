# Media server for video visits

Without a media server, sound and picture go straight between the devices, for up to 6 people. With one, each device sends once to the server and the
server passes it on: up to 60 people, networks that block direct connections, and people who join by phone.

We run [LiveKit](https://docs.livekit.io/transport/self-hosting/) ourselves (Apache 2.0). It keeps nothing. The visit room on our server decides who is in a
visit; each device then tells the media server who may receive its sound and picture (`web/src/modules/visits/sfu.ts`).

## The server
- One machine or container with a public address. Tested with version 1.14.1.
- Open to the outside: 443 (sign-in, through the web proxy to port 7880), 7881/tcp and 50000-60000/udp (sound and picture, encrypted).
- Its configuration needs `keys` with one key and a secret of at least 32 characters, and `room.enable_remote_unmute: true`, so that a host can turn a caller's sound on again.

## Settings of the API
| Setting | Value |
| --- | --- |
| `VISIT_MEDIA_PROVIDER` | `livekit` |
| `LIVEKIT_URL` | The address devices use, `wss://…` |
| `LIVEKIT_API_URL` | Only when our server reaches it at another address |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | The key and secret of its configuration |
| `VISIT_MAX_PARTICIPANTS` | 60 when left out |

When the address or a key is missing, visits run without the media server. Before an agency with real members uses it, the server stands in the register of
outside services as "Video and sound of visits", provider `livekit`, approved.

## Joining by phone
This needs a number at the phone service (Twilio) and LiveKit's SIP service beside the media server.
1. An inbound trunk with a user name and password, and `headers_to_attributes: { "X-Seat": "seat" }`.
2. A dispatch rule of the kind "callee" without a prefix or random part, and `hide_phone_number: true`: a caller then arrives in the visit whose ID was called, and nobody sees their number.
3. The settings `LIVEKIT_SIP_HOST`, `LIVEKIT_SIP_USER` and `LIVEKIT_SIP_PASSWORD`.
4. At the phone service, the voice address of the agency's number is `<API address>/api/public/visit-dial/answer` (POST).

The join page then shows the number and the PIN of the visit, and a host can call a guest into it. The server knows a caller by the seat in `X-Seat`; the caller waits
in the waiting room, and hears nothing before the host lets them in.
