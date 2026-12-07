from django.db import transaction
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers
from rest_framework.validators import UniqueValidator

from .models import CollectionPoint, ResidentReport, UserProfile

User = get_user_model()


class CollectionPointSerializer(serializers.ModelSerializer):
    assigned_driver = serializers.PrimaryKeyRelatedField(read_only=True)
    assigned_driver_name = serializers.SerializerMethodField()

    class Meta:
        model = CollectionPoint
        fields = (
            "id",
            "name",
            "area",
            "fill_percentage",
            "status",
            "assigned_driver",
            "assigned_driver_name",
            "created_at",
        )
        read_only_fields = (
            "id",
            "fill_percentage",
            "status",
            "assigned_driver",
            "assigned_driver_name",
            "created_at",
        )

    def get_assigned_driver_name(self, point):
        if not point.assigned_driver:
            return None
        return point.assigned_driver.get_full_name() or point.assigned_driver.get_username()


class ResidentReportSerializer(serializers.ModelSerializer):
    reporter = serializers.CharField(source="reporter.username", read_only=True)
    reporter_name = serializers.SerializerMethodField()
    collection_point = serializers.PrimaryKeyRelatedField(
        queryset=CollectionPoint.objects.filter(
            status=CollectionPoint.Status.APPROVED
        ),
        required=False,
        allow_null=True,
    )

    class Meta:
        model = ResidentReport
        fields = (
            "id",
            "title",
            "location",
            "description",
            "reported_fill_percentage",
            "collection_point",
            "reporter",
            "reporter_name",
            "status",
            "created_at",
        )
        read_only_fields = ("id", "reporter", "status", "created_at")

    @transaction.atomic
    def create(self, validated_data):
        report = super().create(validated_data)
        point = report.collection_point
        if point and report.reported_fill_percentage is not None:
            point.fill_percentage = report.reported_fill_percentage
            point.save(update_fields=("fill_percentage",))
        return report

    def get_reporter_name(self, report):
        return report.reporter.get_full_name() or report.reporter.get_username()


class DriverSerializer(serializers.ModelSerializer):
    name = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ("id", "username", "name")
        read_only_fields = fields

    def get_name(self, user):
        return user.get_full_name() or user.get_username()


class AssignDriverSerializer(serializers.Serializer):
    assigned_driver = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.filter(
            is_active=True,
            profile__role=UserProfile.Role.DRIVER,
        ),
        allow_null=True,
        required=True,
    )


class UserSerializer(serializers.ModelSerializer):
    name = serializers.SerializerMethodField()
    role = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ("id", "username", "name", "role")
        read_only_fields = fields

    def get_name(self, user):
        return user.get_full_name() or user.get_username()

    def get_role(self, user):
        if user.is_superuser:
            return UserProfile.Role.SYSTEM
        return user.profile.role


class UserCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=150)
    username = serializers.CharField(
        max_length=150,
        validators=[UniqueValidator(queryset=User.objects.all())],
    )
    password = serializers.CharField(write_only=True, trim_whitespace=False)
    role = serializers.ChoiceField(choices=UserProfile.Role.choices)

    def validate_password(self, password):
        validate_password(password)
        return password

    @transaction.atomic
    def create(self, validated_data):
        name = validated_data.pop("name").strip()
        first_name, _, last_name = name.partition(" ")
        role = validated_data.pop("role")
        user = User.objects.create_user(
            first_name=first_name,
            last_name=last_name,
            **validated_data,
        )
        user.profile.role = role
        user.profile.save(update_fields=("role",))
        return user

    def to_representation(self, user):
        return UserSerializer(user, context=self.context).data


class UserPasswordSerializer(serializers.Serializer):
    password = serializers.CharField(write_only=True, trim_whitespace=False)

    def validate_password(self, password):
        validate_password(password, user=self.context["user"])
        return password
