from django.apps import AppConfig


class WasteAppConfig(AppConfig):
    name = 'waste_app'

    def ready(self):
        from . import signals
